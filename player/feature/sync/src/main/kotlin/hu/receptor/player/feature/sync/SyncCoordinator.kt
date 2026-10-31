package hu.receptor.player.feature.sync

import hu.receptor.player.data.network.dto.PlayerCommand
import hu.receptor.player.core.common.FleetStagger
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.common.Sleeper
import hu.receptor.player.core.model.Loop
import hu.receptor.player.core.model.LoopFingerprint
import hu.receptor.player.core.time.ClockOffsetTracker
import hu.receptor.player.core.time.HourBoundaries
import hu.receptor.player.core.time.WallClock
import hu.receptor.player.data.network.DeviceSecretStore
import hu.receptor.player.data.network.PlayerApiError
import hu.receptor.player.data.network.dto.HeartbeatRequest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.selects.select

/**
 * Owns the periodic conversation with the server.
 *
 * Three independent loops, each honouring the interval the *server* supplies rather than a
 * hardcoded one — `nextHeartbeatSeconds` and `nextPollSeconds` are how the backend controls
 * fleet load, and ignoring them would take that lever away.
 *
 * This is a foreground-service concern and not WorkManager's, because WorkManager's minimum
 * periodic interval is 15 minutes and cannot express a 60-second heartbeat.
 *
 * Only the heartbeat loop is wired in Phase 1; the playlist and play-log loops arrive with
 * the layers they depend on.
 */
class SyncCoordinator(
    private val apiSource: ApiSource,
    private val secrets: DeviceSecretStore,
    private val registration: RegistrationManager,
    private val telemetry: DeviceTelemetryProvider,
    private val status: PlayerStatusSource,
    private val offsetTracker: ClockOffsetTracker,
    private val wallClock: WallClock,
    private val playlistSync: PlaylistSync? = null,
    private val playLogUploader: PlayLogUploader? = null,
    /** Null on a unit with no screen to capture — a bench build, or a test. */
    private val screenshots: ScreenshotService? = null,
    private val logUploads: LogUploadService? = null,
    /**
     * Commands the app itself carries out — today `setVolume`. Called on every heartbeat that
     * brings any; the receiver de-duplicates by requestId (commands repeat until echoed).
     */
    private val onDeviceCommands: (List<PlayerCommand>) -> Unit = {},
    /** Invoked when a loop is fully downloaded and verified. Phase 3 starts playing it. */
    /** The loop to play, and the playlist JSON it was built from (for persistence). */
    private val onLoopReady: (Loop, String) -> Unit = { _, _ -> },
    private val sleeper: Sleeper = Sleeper.Real,
    private val log: PlayerLog = PlayerLog.NoOp,
) {

    private val _state = MutableStateFlow(SyncState())
    val state: StateFlow<SyncState> = _state.asStateFlow()

    data class SyncState(
        val registration: RegistrationState = RegistrationState.AwaitingProvisioning,
        val lastHeartbeatAtMs: Long? = null,
        val consecutiveHeartbeatFailures: Int = 0,
        val serverPlaylistVersion: String? = null,
        /** The loop actually running. Null until the first full download succeeds. */
        val activeFingerprint: LoopFingerprint? = null,
        val activePlaylistVersion: String? = null,
        val lastPlaylistPollAtMs: Long? = null,
        val downloadsPending: Boolean = false,
        val clockOffsetMs: Long = 0,
        val clockDriftWarning: Boolean = false,
        val deactivated: Boolean = false,
        val pendingPlayLogHours: Int = 0,
        val lastError: String? = null,
        /** Future loops in the last playlist, and whether their creatives are all local (D51). */
        val upcomingLoops: Int = 0,
        val upcomingReady: Boolean = true,
    )

    fun start(scope: CoroutineScope) {
        scope.launch { heartbeatLoop(scope) }
        // Always started. Whether a server URL exists yet is a per-poll question, not a
        // startup one — see MediaSource for the bug that taught us this.
        playlistSync?.let { sync -> scope.launch { playlistLoop(scope, sync) } }
        playLogUploader?.let { uploader -> scope.launch { playLogLoop(scope, uploader) } }
    }

    /**
     * Polls the playlist on the server-supplied cadence.
     *
     * Independent of the heartbeat loop on purpose: a stalled or backing-off heartbeat must
     * not stop content updates, and vice versa. A screen showing last week's advert because
     * telemetry was unhappy would be a poor trade.
     */
    private suspend fun playlistLoop(scope: CoroutineScope, sync: PlaylistSync) {
        val backoff = Backoff()

        while (scope.isActive) {
            var intervalMs = DEFAULT_POLL_SEC * 1000L
            val presented = secrets.deviceSecret()

            // Nothing useful can come of polling without a credential, and the 401 it would
            // earn is exactly what used to race registration.
            if (presented == null) {
                sleeper.sleep(UNPROVISIONED_POLL_MS)
                continue
            }

            val outcome = sync.poll(_state.value.activeFingerprint)
            _state.value = _state.value.copy(upcomingLoops = sync.upcomingLoops, upcomingReady = sync.upcomingReady)
            when (outcome) {
                is PlaylistOutcome.Unchanged -> {
                    backoff.reset()
                    lastNextPollSeconds = outcome.nextPollSeconds
                    _state.value = _state.value.copy(
                        lastPlaylistPollAtMs = wallClock.nowMs(), downloadsPending = false,
                    )
                }
                is PlaylistOutcome.ReadyToSwap -> {
                    backoff.reset()
                    lastNextPollSeconds = outcome.nextPollSeconds
                    _state.value = _state.value.copy(
                        activeFingerprint = outcome.loop.fingerprint,
                        activePlaylistVersion = outcome.loop.playlistVersion.raw,
                        lastPlaylistPollAtMs = wallClock.nowMs(),
                        downloadsPending = false,
                    )
                    onLoopReady(outcome.loop, outcome.rawJson)
                }
                is PlaylistOutcome.DownloadsPending -> {
                    // The current loop keeps playing. Retry sooner than a full poll
                    // interval, but backed off, because the usual cause is a slow or
                    // congested link rather than anything that will change instantly.
                    _state.value = _state.value.copy(downloadsPending = true)
                    intervalMs = backoff.nextDelayMs()
                }
                is PlaylistOutcome.Failed -> {
                    if (outcome.authRejected) registration.onCredentialRejected(presented)
                    intervalMs = backoff.nextDelayMs()
                }
                PlaylistOutcome.NotProvisioned -> intervalMs = UNPROVISIONED_POLL_MS
            }

            // Honour the server's cadence when it gave us one; it is how the backend
            // controls fleet load.
            val serverInterval = lastNextPollSeconds
            if (serverInterval != null && intervalMs == DEFAULT_POLL_SEC * 1000L) {
                intervalMs = serverInterval.coerceIn(MIN_INTERVAL_SEC, MAX_INTERVAL_SEC) * 1000L
            }
            sleepUnlessNudged(intervalMs)
        }
    }

    /**
     * Waits for the next poll, but wakes early when a heartbeat reports a playlist version
     * other than the one playing (player-api §4: "if different from yours, fetch the
     * playlist now"). Without it a booking change waits out the whole poll interval.
     */
    private suspend fun sleepUnlessNudged(ms: Long) = coroutineScope {
        val wait = async { sleeper.sleep(ms) }
        select {
            wait.onAwait {}
            pollNow.onReceive { log.i(TAG, "Heartbeat reports a new playlist; polling now") }
        }
        wait.cancel()
    }

    /** Conflated: several nudges during one wait still mean one early poll. */
    private val pollNow = Channel<Unit>(Channel.CONFLATED)

    /** The server version an early poll was last asked for; never asked for twice. */
    @Volatile private var nudgedFor: String? = null

    @Volatile private var lastNextPollSeconds: Int? = null

    /**
     * Ships completed hours of proof-of-play.
     *
     * Runs on its own loop, independent of the heartbeat and the playlist, because this is
     * billing evidence: an upload backlog must not be held hostage by a content poll that is
     * backing off, and a play-log failure must not stop content updating.
     *
     * The wake-up is deliberately jittered across the hour. Twenty-five devices uploading on
     * the stroke of the hour would hit one server and one shared 2.4 GHz access point
     * simultaneously, for no benefit — the evidence is hourly, not real-time.
     */
    private suspend fun playLogLoop(scope: CoroutineScope, uploader: PlayLogUploader) {
        val backoff = Backoff()
        // Stable per device rather than random at startup: a random offset would
        // re-synchronise the fleet after any event that restarted them all at once, which
        // is exactly the case that matters.
        val jitterMs = FleetStagger.offsetMs(secrets.deviceId(), PLAYLOG_JITTER_WINDOW_MS)

        // One attempt at startup, so a device returning from an outage does not sit on its
        // buffer until the next hour rolls over.
        var delayMs = STARTUP_UPLOAD_DELAY_MS

        while (scope.isActive) {
            sleeper.sleep(delayMs)

            val result = uploader.uploadPending()
            _state.value = _state.value.copy(
                pendingPlayLogHours = uploader.pendingHours(),
            )

            when {
                result.authRejected -> {
                    registration.onCredentialRejected(secrets.deviceSecret())
                    delayMs = backoff.nextDelayMs()
                }
                result.failed -> delayMs = backoff.nextDelayMs()
                else -> {
                    backoff.reset()
                    runCatching { uploader.prune() }
                    delayMs = msUntilNextHour() + jitterMs
                }
            }
        }
    }

    private fun msUntilNextHour(): Long {
        val now = wallClock.nowMs()
        val nextHour = HourBoundaries.hourStartMs(now) + HourBoundaries.HOUR_MS
        return (nextHour - now).coerceAtLeast(1_000)
    }

    private suspend fun heartbeatLoop(scope: CoroutineScope) {
        // Nothing wakes this wait when the network returns, so a long one would show a recovered
        // unit as offline, and could get it rebooted by the connection watchdog (D53).
        val backoff = Backoff(maxMs = HEARTBEAT_MAX_BACKOFF_MS)
        var intervalSec = DEFAULT_HEARTBEAT_SEC

        while (scope.isActive) {
            val registered = registration.ensureRegistered()
            _state.value = _state.value.copy(registration = registered)

            if (registered !is RegistrationState.Registered) {
                // An unprovisioned unit polls slowly for a server URL rather than backing
                // off forever: provisioning can arrive after the service has started.
                if (apiSource.current() == null) {
                    _state.value = _state.value.copy(registration = registered)
                    sleeper.sleep(UNPROVISIONED_POLL_MS)
                    continue
                }
                // Nothing useful to say to the server yet. A dead token is not retried
                // quickly — only an operator issuing a new one can resolve it.
                sleeper.sleep(
                    if (registered is RegistrationState.TokenUnusable) UNUSABLE_TOKEN_RETRY_MS
                    else backoff.nextDelayMs()
                )
                continue
            }

            // Captured before the call so a 401 can be attributed to the exact credential
            // that produced it.
            val presented = secrets.deviceSecret()
            when (val outcome = sendHeartbeat()) {
                is HeartbeatOutcome.Success -> {
                    backoff.reset()
                    intervalSec = outcome.nextHeartbeatSeconds
                    // Launched, never awaited: a capture and upload must not delay the next
                    // heartbeat, which is what tells the operator this unit is alive.
                    if (outcome.commands.isNotEmpty()) {
                        scope.launch { screenshots?.handle(outcome.commands) }
                        scope.launch { logUploads?.handle(outcome.commands) }
                        runCatching { onDeviceCommands(outcome.commands) }
                            .onFailure { log.w(TAG, "Device command failed", it) }
                    }
                    sleeper.sleep(intervalSec * 1000L)
                }
                is HeartbeatOutcome.Deactivated -> {
                    // 403 must never stop playout. Keep heartbeating, slowly, so the box
                    // stays visibly alive to the operator who deactivated it.
                    sleeper.sleep(DEACTIVATED_HEARTBEAT_MS)
                }
                is HeartbeatOutcome.CredentialRejected -> {
                    registration.onCredentialRejected(presented)
                    sleeper.sleep(backoff.nextDelayMs())
                }
                is HeartbeatOutcome.Retry -> sleeper.sleep(backoff.nextDelayMs())
            }
        }
    }

    private sealed interface HeartbeatOutcome {
        data class Success(
            val nextHeartbeatSeconds: Int,
            val commands: List<PlayerCommand> = emptyList(),
        ) : HeartbeatOutcome
        data object Deactivated : HeartbeatOutcome
        data object CredentialRejected : HeartbeatOutcome
        data object Retry : HeartbeatOutcome
    }

    private suspend fun sendHeartbeat(): HeartbeatOutcome {
        val api = apiSource.current() ?: return HeartbeatOutcome.Retry
        val hardware = status.hardwareIfDue()
        val events = status.pendingEvents().take(MAX_EVENTS_PER_HEARTBEAT)
        val request = HeartbeatRequest(
            // The RAW device clock: it is the input to the server's offset calculation, so
            // correcting it here would make the server compute an offset of zero and hide
            // exactly the drift we need to see.
            sentAt = HourBoundaries.formatUtc(wallClock.nowMs()),
            appVersion = telemetry.appVersion(),
            playlistVersion = status.activePlaylistVersion(),
            uptimeSec = telemetry.uptimeSec(),
            freeStorageBytes = telemetry.freeStorageBytes(),
            totalStorageBytes = telemetry.totalStorageBytes(),
            freeMemoryBytes = telemetry.freeMemoryBytes(),
            screenOn = telemetry.screenOn(),
            networkType = telemetry.networkType(),
            lastPlaybackError = status.lastPlaybackError(),
            pendingPlayLogHours = status.pendingPlayLogHours(),
            audioPercent = status.audioPercent(),
            appliedVolumeRequestId = status.appliedVolumeRequestId(),
            brightnessPercent = status.brightnessPercent(),
            appliedBrightnessRequestId = status.appliedBrightnessRequestId(),
            appliedRebootRequestId = status.appliedRebootRequestId(),
            connectivityRebootAt = status.connectivityRebootAtMs()?.let(HourBoundaries::formatUtc),
            hardware = hardware,
            events = events.takeIf { it.isNotEmpty() },
        )

        return api.heartbeat(request).fold(
            onSuccess = { response ->
                response.clockOffsetSec?.let(offsetTracker::record)
                runCatching {
                    status.onHeartbeatAccepted(response.acceptedEventIds, sentHardware = hardware != null)
                    response.updateManifestVersion?.let(status::onUpdateManifestVersion)
                }.onFailure { log.w(TAG, "Heartbeat follow-up failed", it) }
                _state.value = _state.value.copy(
                    lastHeartbeatAtMs = wallClock.nowMs(),
                    consecutiveHeartbeatFailures = 0,
                    serverPlaylistVersion = response.playlistVersion,
                    clockOffsetMs = offsetTracker.offsetMs(),
                    clockDriftWarning = response.clockDriftWarning,
                    deactivated = false,
                    lastError = null,
                )
                if (response.clockDriftWarning) {
                    log.w(TAG, "Server reports clock drift: ${response.clockOffsetSec}s")
                }
                if (shouldPollEarly(response.playlistVersion, status.activePlaylistVersion(), nudgedFor)) {
                    nudgedFor = response.playlistVersion
                    pollNow.trySend(Unit)
                }
                HeartbeatOutcome.Success(
                    nextHeartbeatSeconds =
                        response.nextHeartbeatSeconds.coerceIn(MIN_INTERVAL_SEC, MAX_INTERVAL_SEC),
                    commands = PlayerCommand.parseAll(response.commands),
                )
            },
            onFailure = { error ->
                _state.value = _state.value.copy(
                    consecutiveHeartbeatFailures = _state.value.consecutiveHeartbeatFailures + 1,
                    deactivated = error is PlayerApiError.DeviceInactive,
                    lastError = error.message,
                )
                when (error) {
                    is PlayerApiError.DeviceInactive -> HeartbeatOutcome.Deactivated
                    is PlayerApiError.Unauthorized -> HeartbeatOutcome.CredentialRejected
                    else -> HeartbeatOutcome.Retry
                }
            },
        )
    }

    internal companion object {
        /**
         * One early poll per server version. If that poll fails, or its downloads stall, the
         * normal cadence and backoff take over — a heartbeat every minute must not turn into
         * a playlist request every minute.
         */
        fun shouldPollEarly(serverVersion: String?, running: String?, alreadyNudged: String?): Boolean =
            serverVersion != null && serverVersion != running && serverVersion != alreadyNudged

        const val TAG = "SyncCoordinator"
        const val DEFAULT_HEARTBEAT_SEC = 60
        const val HEARTBEAT_MAX_BACKOFF_MS = 2 * 60_000L
        /** The server accepts 200; a backlog drains over a few heartbeats instead. */
        const val MAX_EVENTS_PER_HEARTBEAT = 50

        // The server dictates the cadence, but not without limit: a bad value must not be
        // able to hammer the fleet or silence it entirely.
        const val MIN_INTERVAL_SEC = 10
        const val MAX_INTERVAL_SEC = 3600

        const val DEACTIVATED_HEARTBEAT_MS = 5 * 60_000L
        const val UNUSABLE_TOKEN_RETRY_MS = 15 * 60_000L
        const val UNPROVISIONED_POLL_MS = 10_000L
        const val DEFAULT_POLL_SEC = 300

        /** Spread the fleet's uploads across the first fifteen minutes of the hour. */
        const val PLAYLOG_JITTER_WINDOW_MS = 15 * 60_000L
        const val STARTUP_UPLOAD_DELAY_MS = 20_000L
    }
}
