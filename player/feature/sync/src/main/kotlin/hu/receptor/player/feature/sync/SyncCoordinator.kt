package hu.receptor.player.feature.sync

import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.common.Sleeper
import hu.receptor.player.core.time.ClockOffsetTracker
import hu.receptor.player.core.time.HourBoundaries
import hu.receptor.player.core.time.WallClock
import hu.receptor.player.data.network.DeviceSecretStore
import hu.receptor.player.data.network.PlayerApiError
import hu.receptor.player.data.network.dto.HeartbeatRequest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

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
        val clockOffsetMs: Long = 0,
        val clockDriftWarning: Boolean = false,
        val deactivated: Boolean = false,
        val lastError: String? = null,
    )

    fun start(scope: CoroutineScope) {
        scope.launch { heartbeatLoop(scope) }
    }

    private suspend fun heartbeatLoop(scope: CoroutineScope) {
        val backoff = Backoff()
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

            when (val outcome = sendHeartbeat()) {
                is HeartbeatOutcome.Success -> {
                    backoff.reset()
                    intervalSec = outcome.nextHeartbeatSeconds
                    sleeper.sleep(intervalSec * 1000L)
                }
                is HeartbeatOutcome.Deactivated -> {
                    // 403 must never stop playout. Keep heartbeating, slowly, so the box
                    // stays visibly alive to the operator who deactivated it.
                    sleeper.sleep(DEACTIVATED_HEARTBEAT_MS)
                }
                is HeartbeatOutcome.CredentialRejected -> {
                    registration.onCredentialRejected()
                    sleeper.sleep(backoff.nextDelayMs())
                }
                is HeartbeatOutcome.Retry -> sleeper.sleep(backoff.nextDelayMs())
            }
        }
    }

    private sealed interface HeartbeatOutcome {
        data class Success(val nextHeartbeatSeconds: Int) : HeartbeatOutcome
        data object Deactivated : HeartbeatOutcome
        data object CredentialRejected : HeartbeatOutcome
        data object Retry : HeartbeatOutcome
    }

    private suspend fun sendHeartbeat(): HeartbeatOutcome {
        val api = apiSource.current() ?: return HeartbeatOutcome.Retry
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
        )

        return api.heartbeat(request).fold(
            onSuccess = { response ->
                response.clockOffsetSec?.let(offsetTracker::record)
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
                HeartbeatOutcome.Success(
                    response.nextHeartbeatSeconds.coerceIn(MIN_INTERVAL_SEC, MAX_INTERVAL_SEC)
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

    private companion object {
        const val TAG = "SyncCoordinator"
        const val DEFAULT_HEARTBEAT_SEC = 60

        // The server dictates the cadence, but not without limit: a bad value must not be
        // able to hammer the fleet or silence it entirely.
        const val MIN_INTERVAL_SEC = 10
        const val MAX_INTERVAL_SEC = 3600

        const val DEACTIVATED_HEARTBEAT_MS = 5 * 60_000L
        const val UNUSABLE_TOKEN_RETRY_MS = 15 * 60_000L
        const val UNPROVISIONED_POLL_MS = 10_000L
    }
}
