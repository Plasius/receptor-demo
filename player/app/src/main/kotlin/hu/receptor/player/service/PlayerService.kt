package hu.receptor.player.service

import hu.receptor.player.core.model.LoopSchedule
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.BroadcastReceiver
import android.content.Intent
import android.content.IntentFilter
import android.os.UserManager
import androidx.core.content.ContextCompat
import android.os.IBinder
import androidx.core.app.NotificationCompat
import dagger.Lazy
import dagger.hilt.android.AndroidEntryPoint
import hu.receptor.player.R
import hu.receptor.player.config.PlayerConfigStore
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.time.ClockOffsetTracker
import hu.receptor.player.core.time.WallClock
import hu.receptor.player.data.network.DeviceSecretStore
import hu.receptor.player.feature.sync.ApiSource
import hu.receptor.player.core.model.PlayLogStore
import hu.receptor.player.data.db.RoomLoopStore
import android.os.Debug
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import hu.receptor.player.core.common.MemoryMonitor
import hu.receptor.player.data.media.MediaTransferStats
import hu.receptor.player.watchdog.AlarmWatchdog
import hu.receptor.player.watchdog.ServiceLiveness
import hu.receptor.player.watchdog.WatchdogWorker
import java.util.concurrent.TimeUnit
import hu.receptor.player.di.RawWallClock
import hu.receptor.player.di.ServerCorrectedClock
import hu.receptor.player.feature.sync.DeviceTelemetryProvider
import hu.receptor.player.feature.sync.PlayerStatusSource
import hu.receptor.player.feature.sync.MediaSource
import hu.receptor.player.feature.sync.PlayLogRecorder
import hu.receptor.player.feature.sync.PlayLogUploader
import hu.receptor.player.feature.sync.PlaylistSync
import hu.receptor.player.feature.sync.RegistrationManager
import hu.receptor.player.feature.sync.ScreenshotService
import hu.receptor.player.feature.sync.SyncCoordinator
import hu.receptor.player.screenshot.ScreenCapture
import hu.receptor.player.kiosk.KioskActivity
import hu.receptor.player.kiosk.KioskController
import hu.receptor.player.playout.PlayoutController
import hu.receptor.player.status.PlayerStatus
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withTimeoutOrNull
import hu.receptor.player.BuildConfig
import hu.receptor.player.core.common.FleetStagger
import hu.receptor.player.feature.sync.FileInfoFeedStore
import hu.receptor.player.feature.sync.InfoFeedSync
import hu.receptor.player.data.media.MediaFileStore
import hu.receptor.player.core.model.Loop
import hu.receptor.player.feature.update.UpdateCoordinator
import hu.receptor.player.feature.update.UpdateDownloader
import hu.receptor.player.feature.update.UpdateHttp
import hu.receptor.player.platform.DeviceStorage
import hu.receptor.player.platform.EncryptedDeviceSecretStore
import hu.receptor.player.update.PrefsUpdateAttempts
import hu.receptor.player.update.SilentApkInstaller
import hu.receptor.player.update.UpdateTrigger
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import java.io.File
import javax.inject.Inject

/**
 * The long-lived process. Owns the sync loops and, from Phase 3, the playout engine.
 *
 * A foreground service rather than WorkManager because WorkManager's minimum periodic
 * interval is 15 minutes and cannot express a 60-second heartbeat or a 300-second poll.
 * WorkManager appears later only as a watchdog that restarts this.
 */
@AndroidEntryPoint
class PlayerService : Service() {

    @Inject lateinit var log: PlayerLog
    @Inject lateinit var rotatingLog: hu.receptor.player.core.common.RotatingLog
    @Inject lateinit var config: PlayerConfigStore
    @Inject lateinit var secretsLazy: Lazy<DeviceSecretStore>
    @Inject lateinit var telemetryLazy: Lazy<DeviceTelemetryProvider>
    @Inject lateinit var hardwareLazy: Lazy<RegistrationManager.HardwareInfo>
    @Inject lateinit var offsetTracker: ClockOffsetTracker
    @Inject @RawWallClock lateinit var wallClock: WallClock
    /** Resolves the client lazily; null until a technician has provisioned a server URL. */
    @Inject lateinit var apiSource: ApiSource
    @Inject lateinit var mediaSource: MediaSource
    @Inject lateinit var transferStats: MediaTransferStats
    @Inject lateinit var loopStoreLazy: Lazy<RoomLoopStore>
    @Inject lateinit var playLogStoreLazy: Lazy<PlayLogStore>
    @Inject lateinit var playLogRecorderLazy: Lazy<PlayLogRecorder>
    @Inject lateinit var liveness: ServiceLiveness
    @Inject lateinit var memory: MemoryMonitor
    @Inject lateinit var transferStatsRef: MediaTransferStats
    @Inject @ServerCorrectedClock lateinit var correctedClock: WallClock
    @Inject lateinit var okHttpLazy: Lazy<OkHttpClient>
    @Inject lateinit var fileStore: MediaFileStore

    private val scope = CoroutineScope(SupervisorJob())

    override fun onCreate() {
        super.onCreate()
        createChannel()
        startForeground(NOTIFICATION_ID, buildNotification())
        log.i(TAG, "Player ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE}) starting")

        // Applied here rather than in the Activity: the service starts on boot, from
        // Application.onCreate and from the device-admin receiver, so it is the earliest
        // point at which the policies can be asserted — including the persistent HOME
        // registration that brings the Activity up in the first place.
        PlayoutController.setAudible(config.audioVolumePercent != null)
        KioskController(this).applyPolicies()

        // Before the liveness tick overwrites the last-alive time, which dates a power loss.
        tamperLog.onServiceStart(liveness.lastAliveMs())
        registerTamperReceivers()

        startSync()
        startUpdater()
        startInfoFeed()
    }

    /**
     * The info screen's live data (spec §6a). Fetched only while the loop contains an info
     * slot; the last good feed is kept on disk so an outage shows slightly old weather rather
     * than an empty screen. Runs on the service scope, never the main thread.
     */
    private fun startInfoFeed() {
        val storage = DeviceStorage.context(this)
        val sync = InfoFeedSync(
            apiSource = apiSource,
            store = FileInfoFeedStore(File(storage.filesDir, "info_feed.json"), log),
            needsFeed = { PlayoutController.readyLoop.value?.hasInfo() == true },
            wallClock = correctedClock,
            stagger = { FleetStagger.offsetMs(secretsLazy.get().deviceId(), INFO_STAGGER_MS) },
            log = log,
        )
        scope.launch { sync.feed.collect { PlayoutController.publishInfoFeed(it) } }
        sync.start(scope)
    }

    /**
     * Parses a loop's info configs once, here, off the main thread — so the slot boundary
     * only ever looks them up. Content-addressed, so a loop seen before costs nothing.
     */
    private fun preloadInfo(loop: Loop) {
        if (!loop.hasInfo()) return
        PlayoutController.infoConfigs.preload(loop) { ref ->
            fileStore.finalFile(ref.contentHash).takeIf { it.isFile }
        }
    }

    /**
     * The self-updater (D40). Off unless this build names a manifest URL.
     *
     * Never allowed to take playout down with it: whatever goes wrong here is logged and the
     * loop keeps playing on the build it has.
     */
    private fun startUpdater() {
        val manifestUrl = BuildConfig.UPDATE_MANIFEST_URL.toHttpUrlOrNull()
        if (manifestUrl == null) {
            log.i(TAG, "Self-update off: this build has no manifest URL")
            return
        }
        try {
            val storage = DeviceStorage.context(this)
            val client = UpdateHttp.client(okHttpLazy.get())
            val updater = UpdateCoordinator(
                manifestUrl = manifestUrl,
                client = client,
                downloader = UpdateDownloader(client, File(storage.filesDir, "updates"), log),
                installer = SilentApkInstaller(this, log),
                attempts = PrefsUpdateAttempts(storage),
                deviceId = { secretsLazy.get().deviceId() },
                assetId = { (secretsLazy.get() as? EncryptedDeviceSecretStore)?.assetId() },
                wallClock = wallClock,
                allowCleartext = BuildConfig.DEBUG,
                log = log,
            )
            UpdateTrigger.coordinator = updater
            updater.start(scope)
            // After a remote reboot, check about a minute in (network up) instead of 5–35.
            val config = PlayerConfigStore(storage)
            if (config.updateCheckAfterReboot) {
                config.clearUpdateCheckAfterReboot()
                scope.launch {
                    delay(UPDATE_CHECK_AFTER_REBOOT_MS)
                    log.i(TAG, "Checking for an update after the remote reboot")
                    updater.checkNow()
                }
            }
            log.i(TAG, "Self-update on: $manifestUrl")
        } catch (e: Exception) {
            log.e(TAG, "Self-update failed to start; playing on", e)
        }
    }

    private fun startSync() {
        // Started unconditionally. A unit sitting on a bench before provisioning is not a
        // failure state — the loop polls for a server URL and picks it up when the
        // provisioning broadcast lands, with no restart needed.
        if (apiSource.current() == null) {
            log.i(TAG, "Not provisioned yet; sync will start when a server URL arrives")
            PlayerStatus.setUnprovisioned()
        }

        val registration = RegistrationManager(
            apiSource = apiSource,
            secrets = secretsLazy.get(),
            tokenSource = object : RegistrationManager.RegistrationTokenSource {
                override fun registrationToken() = config.registrationToken
                override fun clearRegistrationToken() = config.clearRegistrationToken()
            },
            telemetry = telemetryLazy.get(),
            hardware = hardwareLazy.get(),
            log = log,
        )

        startWatchdogs()
        ensurePlayoutVisible("service started")
        restoreLastLoop()
        reconcileCacheWhenAvailable()

        val coordinator = SyncCoordinator(
            apiSource = apiSource,
            secrets = secretsLazy.get(),
            registration = registration,
            telemetry = telemetryLazy.get(),
            status = statusSource,
            offsetTracker = offsetTracker,
            wallClock = wallClock,
            playlistSync = PlaylistSync(apiSource, mediaSource, log),
            playLogUploader = PlayLogUploader(apiSource, playLogStoreLazy.get(), correctedClock, log),
            screenshots = ScreenshotService(apiSource, ScreenCapture.source, log),
            logUploads = hu.receptor.player.feature.sync.LogUploadService(apiSource, rotatingLog::tail, log),
            onDeviceCommands = ::handleDeviceCommands,
            onLoopReady = { loop, rawJson ->
                log.i(TAG, "Loop ready to play: ${loop.slots.size} slots, ${loop.loopDurationSec}s")
                // The whole schedule — this loop plus any future ones — so the unit can switch
                // on time by its own clock even if it is offline when that moment comes.
                schedule = scheduleFrom(rawJson) ?: LoopSchedule(loop)
                publishScheduled("playlist")
                // Persisted so a restart resumes it without waiting for a poll — which is
                // what makes offline playout actually work.
                scope.launch { loopStoreLazy.get().saveActive(loop, rawJson = rawJson, atMs = wallClock.nowMs()) }
            },
            log = log,
        )
        // The recorder is handed to the playout side through the same process-scoped
        // controller the loop travels on: the Activity owns playout and can be recreated,
        // while this service and the database outlive it.
        PlayoutController.attachRecorder(playLogRecorderLazy.get(), correctedClock)
        PlayerStatus.observe(coordinator.state, scope)
        coordinator.start(scope)
        log.i(TAG, "Sync started (server=${config.serverUrl ?: "pending provisioning"})")
    }

    /**
     * Brings the playout Activity to the front if it is not already there.
     *
     * The design originally leaned on the persistent HOME registration to do this: the
     * system launches the app at boot and relaunches it when the process dies, with no code
     * of ours involved. On a vivo test device that turned out to be **false** — the stock
     * launcher won the HOME race despite `addPersistentPreferredActivity`, so after a reboot
     * the service was running, the loop was downloaded, and the screen showed the vendor's
     * home screen.
     *
     * That is a vendor behaviour, which means it is exactly the kind of thing that varies
     * across a fleet running firmware nobody here controls. So the app no longer depends on
     * winning that race: if it is device owner and playout should be visible, it puts itself
     * in front.
     *
     * Gated on device-owner status deliberately. On a development install this would fight
     * whoever is using the device, and a player that hijacks the foreground of an ordinary
     * phone is a bug rather than a feature.
     */
    private fun ensurePlayoutVisible(reason: String) {
        if (!KioskController(this).isDeviceOwner) return
        // A technician in the PIN window is using the device; pulling playout over them
        // would make the window useless. It re-locks itself when the window closes.
        if (hu.receptor.player.kiosk.KioskMaintenance.isOpen) return
        runCatching {
            startActivity(
                Intent(this, KioskActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    .addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
            )
            log.i(TAG, "Brought playout to the foreground ($reason)")
        }.onFailure { log.w(TAG, "Could not foreground playout ($reason)", it) }
    }

    /**
     * Starts the layers that keep an unattended box alive.
     *
     * Four of them, deliberately independent, because each covers a failure the others
     * cannot see:
     *
     *  1. the HOME registration relaunches the process whenever it dies — the backstop, and
     *     the only one that needs no code of ours running;
     *  2. `START_STICKY` plus `onTaskRemoved` brings the service back on its own;
     *  3. WorkManager and AlarmManager independently restart a service that has stopped
     *     reporting, on two different schedulers, because JobScheduler is genuinely
     *     unreliable on some AOSP builds;
     *  4. the engine's stalled-video check catches a screen that has frozen while the app still
     *     looks healthy (NOTHING_RENDERED, then a reboot; D55).
     */
    private fun startWatchdogs() {
        scheduleWorkManagerWatchdog()
        AlarmWatchdog(this).schedule()

        scope.launch {
            while (isActive) {
                liveness.markAlive(System.currentTimeMillis())
                // Cheap, and it is what recovers a screen that a vendor launcher, a system
                // dialog or a crash has pushed our Activity behind.
                ensurePlayoutVisible("liveness tick")
                // An offline unit asks for its provisioned Wi-Fi explicitly, because some
                // firmware gives up auto-joining a network after one failed attempt.
                wifiKeeper.tick(System.currentTimeMillis())
                // Server unreachable for long: Wi-Fi reconnect at 10 min, a reboot at 30 (D53).
                connectionWatchdog()
                trackOutage()
                PlayerStatus.clearPlaybackErrorAfter(PLAYBACK_ERROR_CLEAN_MS)
                // Switches to a pre-loaded future loop when its time comes, online or not.
                publishScheduled("clock")
                // Volume is changed only in the maintenance window; anything that moves it while
                // locked (the panel's own buttons, via firmware) is put back within a minute.
                hu.receptor.player.kiosk.KioskController(this@PlayerService).enforceVolumeWhileLocked()
                // Populated once so a technician tapping the corner on a fresh boot still
                // sees which device they are standing in front of.
                if (PlayerStatus.assetId == null) {
                    PlayerStatus.assetId = (secretsLazy.get() as? hu.receptor.player.platform.EncryptedDeviceSecretStore)?.assetId()
                }
                sampleMemory()
                rebootIfDue()
                delay(LIVENESS_INTERVAL_MS)
            }
        }
    }

    /**
     * Samples both heaps and reports sustained growth.
     *
     * The Java heap alone would miss most of it: hardware bitmaps and codec buffers live in
     * the native heap, which is where this app's pressure actually is.
     */
    private val wifiKeeper by lazy {
        hu.receptor.player.provisioning.WifiKeeper(
            hu.receptor.player.platform.DeviceStorage.context(this), log,
        )
    }

    private var memorySampleCounter = 0

    private val serviceStartedAtMs = System.currentTimeMillis()
    private val connectionPolicy = hu.receptor.player.provisioning.ConnectionWatchdogPolicy()

    @Suppress("DEPRECATION")
    private fun connectionWatchdog() {
        runCatching {
            val display = PlayerStatus.display.value
            val expected = display.registration is hu.receptor.player.feature.sync.RegistrationState.Registered &&
                !display.deactivated
            if (!expected || hu.receptor.player.kiosk.KioskMaintenance.isOpen) return
            if (!hu.receptor.player.kiosk.KioskController(this).isDeviceOwner) return
            val now = System.currentTimeMillis()
            val reachedAt = maxOf(PlayerStatus.lastHeartbeatAtMs ?: 0L, serviceStartedAtMs)
            val config = PlayerConfigStore(hu.receptor.player.platform.DeviceStorage.context(this))
            val hasNetwork = getSystemService(android.net.ConnectivityManager::class.java)?.activeNetwork != null
            when (connectionPolicy.onTick(now, reachedAt, config.connectivityRebootAtMs, android.os.SystemClock.elapsedRealtime(), hasNetwork)) {
                hu.receptor.player.provisioning.ConnectionWatchdogPolicy.Action.RECONNECT_WIFI -> {
                    val wifi = applicationContext.getSystemService(android.content.Context.WIFI_SERVICE) as android.net.wifi.WifiManager
                    if (!wifi.isWifiEnabled) return
                    log.w(TAG, "Server unreachable for 10 min; reconnecting Wi-Fi")
                    wifi.disconnect()
                    wifi.reconnect()
                }
                hu.receptor.player.provisioning.ConnectionWatchdogPolicy.Action.REBOOT -> {
                    config.connectivityRebootAtMs = now
                    scheduledRestart.rebootDevice("No network for 30 min; rebooting to recover the connection")
                }
                hu.receptor.player.provisioning.ConnectionWatchdogPolicy.Action.NONE -> Unit
            }
        }.onFailure { log.w(TAG, "Connection watchdog failed", it) }
    }

    private val outageTracker by lazy {
        val prefs = DeviceStorage.context(this).getSharedPreferences("outage", Context.MODE_PRIVATE)
        hu.receptor.player.provisioning.OutageTracker(
            load = { prefs.getString("current", null) },
            save = { prefs.edit().putString("current", it).apply() },
        )
    }

    /** Tallies an outage from the inside, and reports it as a heartbeat event on return. */
    private fun trackOutage() {
        runCatching {
            if (PlayerStatus.display.value.registration !is hu.receptor.player.feature.sync.RegistrationState.Registered) return
            outageTracker.onTick(System.currentTimeMillis(), PlayerStatus.lastHeartbeatAtMs, serviceStartedAtMs, wifiKeeper::snapshot)
                ?.let { report ->
                    log.w(TAG, "Connection restored after an outage: $report")
                    tamperLog.record("outage", detail = report)
                }
        }.onFailure { log.w(TAG, "Outage tracking failed", it) }
    }

    private val scheduledRestart by lazy { hu.receptor.player.watchdog.ScheduledRestart(this, log) }

    /** The daily 04:30 reboot; never while a technician has the kiosk open. */
    private fun rebootIfDue() {
        if (hu.receptor.player.kiosk.KioskMaintenance.isOpen) return
        val local = java.time.Instant.ofEpochMilli(correctedClock.nowMs())
            .atZone(java.time.ZoneId.of(hu.receptor.player.kiosk.KioskController.FLEET_TIME_ZONE))
        val deviceId = runCatching { secretsLazy.get().deviceId() }.getOrNull()
        if (scheduledRestart.shouldReboot(local.hour * 60 + local.minute, android.os.SystemClock.elapsedRealtime(), deviceId)) {
            scheduledRestart.rebootDevice("Scheduled daily reboot")
        }
    }

    private fun sampleMemory() {
        memorySampleCounter++
        // Every fifth liveness tick, i.e. roughly every five minutes.
        if (memorySampleCounter % MEMORY_SAMPLE_EVERY != 0) return

        val runtime = Runtime.getRuntime()
        memory.record(
            MemoryMonitor.Sample(
                atMs = System.currentTimeMillis(),
                javaHeapBytes = runtime.totalMemory() - runtime.freeMemory(),
                nativeHeapBytes = Debug.getNativeHeapAllocatedSize(),
            )
        )
        memory.suspectedLeak()?.let { verdict ->
            log.e(TAG, "Possible memory leak: $verdict")
            PlayerStatus.lastPlaybackError = "memory: $verdict".take(500)
        }
    }

    /**
     * Resumes the last fully-downloaded loop, before any network call is attempted.
     *
     * The case this exists for is a unit that reboots **during an outage**: polling will
     * fail, so without a persisted loop the screen would stay black indefinitely — and that
     * is exactly the situation where nobody is watching. The creatives are already durable
     * in the content-addressed cache, so restoring costs no bandwidth.
     */
    private fun restoreLastLoop() {
        scope.launch {
            val store = loopStoreLazy.get()
            // The playlist as received rebuilds the schedule exactly — rotation lists and
            // future loops included. The column-by-column copy is the fallback for loops
            // saved by older builds.
            val restored = runCatching { store.loadActiveRawJson()?.let(::scheduleFrom) }.getOrNull()
                ?: runCatching { store.loadActive() }.getOrNull()?.let { LoopSchedule(it) }
                ?: return@launch
            schedule = restored
            log.i(TAG, "Resumed stored schedule: current ${restored.current.fingerprint}, ${restored.upcoming.size} upcoming")
            publishScheduled("restore")
        }
    }

    /** Everything the server sent: the current loop and the future ones. */
    @Volatile private var schedule: LoopSchedule? = null
    @Volatile private var publishedFingerprint: hu.receptor.player.core.model.LoopFingerprint? = null

    private fun scheduleFrom(rawJson: String): LoopSchedule? =
        rawJson.takeIf { it.isNotBlank() }?.let { raw ->
            runCatching {
                hu.receptor.player.data.network.LoopBuilder.buildSchedule(
                    hu.receptor.player.data.network.PlayerJson.create().decodeFromString(
                        hu.receptor.player.data.network.dto.PlaylistResponse.serializer(), raw,
                    )
                )
            }.onFailure { log.w(TAG, "Stored playlist unreadable; using the loop alone", it) }.getOrNull()
        }

    /**
     * Hands playout whichever loop the schedule says is active now. Called on a new playlist,
     * on restore, and on every one-minute tick — the tick is what switches an offline unit to
     * a future loop when its time comes. The engine swaps at the next loop boundary.
     */
    private fun publishScheduled(reason: String) {
        val s = schedule ?: return
        val active = s.activeAt(correctedClock.nowMs())
        if (active.fingerprint == publishedFingerprint) return
        publishedFingerprint = active.fingerprint
        PlayerStatus.activePlaylistVersion = active.playlistVersion.raw
        // Handed to the Activity, which owns the render planes. It may not exist yet; the
        // loop waits in the controller until it does.
        PlayoutController.publish(active)
        preloadInfo(active)
        if (active !== s.current) log.i(TAG, "Scheduled loop now active ($reason): ${active.fingerprint}")
    }

    /**
     * Reconciles the cache against disk once a server URL exists.
     *
     * Cheap by design — existence and length only, never a full re-hash, which on slow eMMC
     * would be minutes of black screen on a public display. It waits for provisioning
     * rather than giving up, since the service routinely starts first.
     */
    private fun reconcileCacheWhenAvailable() {
        scope.launch {
            val media = withTimeoutOrNull(RECONCILE_WAIT_MS) {
                var repo = mediaSource.current()
                while (repo == null) {
                    delay(RECONCILE_POLL_MS)
                    repo = mediaSource.current()
                }
                repo
            } ?: return@launch

            val result = media.reconcile()
            if (result.adoptedOrphans > 0 || result.droppedRows > 0) {
                log.i(
                    TAG,
                    "Cache reconciled: ${result.adoptedOrphans} orphan(s) adopted, " +
                        "${result.droppedRows} stale row(s) dropped",
                )
            }
        }
    }

    /**
     * What the heartbeat reports about playout. Phase 3 and 4 fill these in; until then the
     * honest answers are "no loop" and "nothing buffered".
     */
    private val statusSource = object : PlayerStatusSource {
        override fun activePlaylistVersion(): String? = PlayerStatus.activePlaylistVersion
        override fun lastPlaybackError(): String? = PlayerStatus.lastPlaybackError
        override fun pendingPlayLogHours(): Int = PlayerStatus.pendingPlayLogHours
        override fun audioPercent(): Int? = runCatching {
            PlayerConfigStore(hu.receptor.player.platform.DeviceStorage.context(this@PlayerService)).audioVolumePercent ?: 0
        }.getOrNull()
        override fun appliedVolumeRequestId(): String? = lastVolumeRequestId
        override fun brightnessPercent(): Int? = runCatching {
            hu.receptor.player.kiosk.BrightnessLevel.percent(
                android.provider.Settings.System.getInt(contentResolver, android.provider.Settings.System.SCREEN_BRIGHTNESS)
            )
        }.getOrNull()
        override fun appliedBrightnessRequestId(): String? = lastBrightnessRequestId
        override fun hardwareIfDue(): hu.receptor.player.data.network.dto.HardwareInfo? {
            val sent = hardwareSentAtMs
            if (sent != null && System.currentTimeMillis() - sent < HARDWARE_EVERY_MS) return null
            return runCatching { hu.receptor.player.security.HardwareIdentity.read(this@PlayerService) }.getOrNull()
        }
        override fun pendingEvents() = tamperLog.pending()
        override fun onHeartbeatAccepted(acceptedEventIds: List<String>, sentHardware: Boolean) {
            tamperLog.acknowledge(acceptedEventIds)
            if (sentHardware) hardwareSentAtMs = System.currentTimeMillis()
        }
        override fun onUpdateManifestVersion(version: String) {
            val config = PlayerConfigStore(hu.receptor.player.platform.DeviceStorage.context(this@PlayerService))
            if (version == config.lastUpdateManifestVersion) return
            config.lastUpdateManifestVersion = version
            log.i(TAG, "Update manifest changed ($version); checking for an update now")
            UpdateTrigger.coordinator?.checkNow()
        }
        override fun connectivityRebootAtMs(): Long? = runCatching {
            PlayerConfigStore(hu.receptor.player.platform.DeviceStorage.context(this@PlayerService)).connectivityRebootAtMs
        }.getOrNull()
        override fun appliedRebootRequestId(): String? = runCatching {
            PlayerConfigStore(hu.receptor.player.platform.DeviceStorage.context(this@PlayerService)).appliedRebootRequestId
        }.getOrNull()
    }

    @Volatile private var lastBrightnessRequestId: String? = null
    /** Asset register: on the first heartbeat after start, then daily. */
    @Volatile private var hardwareSentAtMs: Long? = null

    /** The last `setVolume` applied; in memory is enough — re-applying a repeat is harmless. */
    @Volatile private var lastVolumeRequestId: String? = null

    /**
     * Receptor sets the volume the same way `SET_AUDIO` does over adb: store it, re-apply the
     * kiosk's audio policy, unmute or mute the player. Like a remote change in the maintenance
     * window, it stands until the next deliberate change.
     */
    private fun handleDeviceCommands(commands: List<hu.receptor.player.data.network.dto.PlayerCommand>) {
        commands.filterIsInstance<hu.receptor.player.data.network.dto.PlayerCommand.SetVolume>()
            .lastOrNull()
            ?.takeIf { it.requestId != lastVolumeRequestId }
            ?.let { cmd ->
                PlayerConfigStore(hu.receptor.player.platform.DeviceStorage.context(this)).audioVolumePercent =
                    cmd.percent.takeIf { it > 0 }
                hu.receptor.player.kiosk.KioskController(this).applyPolicies()
                PlayoutController.setAudible(cmd.percent > 0)
                lastVolumeRequestId = cmd.requestId
                log.i(TAG, "Volume set to ${cmd.percent}% from Receptor (${cmd.requestId})")
            }
        commands.filterIsInstance<hu.receptor.player.data.network.dto.PlayerCommand.SetBrightness>()
            .lastOrNull()
            ?.takeIf { it.requestId != lastBrightnessRequestId }
            ?.let { cmd ->
                PlayerConfigStore(hu.receptor.player.platform.DeviceStorage.context(this)).brightnessPercent = cmd.percent
                hu.receptor.player.kiosk.KioskController(this).applyBrightness(cmd.percent)
                lastBrightnessRequestId = cmd.requestId
                log.i(TAG, "Brightness set to ${cmd.percent}% from Receptor (${cmd.requestId})")
            }
        commands.filterIsInstance<hu.receptor.player.data.network.dto.PlayerCommand.Reboot>()
            .lastOrNull()
            ?.let { cmd ->
                val config = PlayerConfigStore(hu.receptor.player.platform.DeviceStorage.context(this))
                // Already done: the server keeps sending it until this heartbeat's echo lands.
                if (cmd.requestId == config.appliedRebootRequestId) return@let
                // Never pull the screen from under a technician; the command expires.
                if (hu.receptor.player.kiosk.KioskMaintenance.isOpen) {
                    log.i(TAG, "Remote reboot ignored: maintenance window open (${cmd.requestId})")
                    return@let
                }
                config.recordRemoteReboot(cmd.requestId)
                scheduledRestart.rebootDevice("Remote reboot from Receptor (${cmd.requestId})")
            }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY

    override fun onTaskRemoved(rootIntent: Intent?) {
        startForegroundService(Intent(this, PlayerService::class.java))
        super.onTaskRemoved(rootIntent)
    }

    /**
     * Enqueues the WorkManager layer of the watchdog stack — once the user is unlocked.
     *
     * The service starts at LOCKED_BOOT_COMPLETED, before the user is unlocked, so playout
     * resumes as early as possible (D39). WorkManager cannot exist that early: it is set up by
     * androidx.startup's content provider, which Android does not create until unlock, and
     * calling it before then threw — the service crashed on every boot and recovered only
     * through the restart seven seconds later, taking the kiosk screen down with it. The
     * alarm watchdog covers the gap; WorkManager joins once the user is unlocked.
     */
    private fun scheduleWorkManagerWatchdog() {
        val users = getSystemService(UserManager::class.java)
        if (users != null && !users.isUserUnlocked) {
            val receiver = object : BroadcastReceiver() {
                override fun onReceive(context: Context, intent: Intent) {
                    runCatching { unregisterReceiver(this) }
                    unlockReceiver = null
                    scheduleWorkManagerWatchdog()
                }
            }
            unlockReceiver = receiver
            ContextCompat.registerReceiver(
                this, receiver, IntentFilter(Intent.ACTION_USER_UNLOCKED),
                ContextCompat.RECEIVER_NOT_EXPORTED,
            )
            log.i(TAG, "User still locked; WorkManager watchdog deferred until unlock")
            return
        }
        runCatching {
            WorkManager.getInstance(this).enqueueUniquePeriodicWork(
                WatchdogWorker.NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                PeriodicWorkRequestBuilder<WatchdogWorker>(
                    WatchdogWorker.INTERVAL_MINUTES, TimeUnit.MINUTES,
                ).build(),
            )
        }.onFailure { log.w(TAG, "WorkManager watchdog not scheduled", it) }
    }

    private var unlockReceiver: BroadcastReceiver? = null

    private val tamperLog by lazy { hu.receptor.player.security.TamperLog(this) }
    private var tamperReceiver: BroadcastReceiver? = null

    /**
     * Shutdown and USB attach (plus the debug-connection monitor), registered at runtime: implicit broadcasts do not reach a
     * manifest receiver on Android 8+, and this service runs for the unit's whole life anyway.
     */
    private fun registerTamperReceivers() {
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                when (intent.action) {
                    Intent.ACTION_SHUTDOWN -> tamperLog.markCleanShutdown()
                    android.hardware.usb.UsbManager.ACTION_USB_DEVICE_ATTACHED -> {
                        @Suppress("DEPRECATION")
                        val device = intent.getParcelableExtra<android.hardware.usb.UsbDevice>(android.hardware.usb.UsbManager.EXTRA_DEVICE)
                        val detail = device?.let { runCatching { hu.receptor.player.security.UsbIdentity.detail(it) }.getOrNull() }
                            ?: "unknown"
                        tamperLog.record("usb_attached", detail = detail)
                        log.w(TAG, "USB device attached: $detail")
                    }
                }
            }
        }
        tamperReceiver = receiver
        runCatching {
            ContextCompat.registerReceiver(
                this, receiver,
                IntentFilter().apply {
                    addAction(Intent.ACTION_SHUTDOWN)
                    addAction(android.hardware.usb.UsbManager.ACTION_USB_DEVICE_ATTACHED)
                },
                ContextCompat.RECEIVER_NOT_EXPORTED,
            )
        }.onFailure { log.w(TAG, "Tamper receivers not registered", it) }
        runCatching { adbMonitor.start(scope) }.onFailure { log.w(TAG, "adb monitor not started", it) }
    }

    private val adbMonitor by lazy {
        hu.receptor.player.security.AdbMonitor(this) { type, detail ->
            tamperLog.record(type, detail = detail)
            log.w(TAG, "Debug connection event: $type ${detail.orEmpty()}")
        }
    }

    override fun onDestroy() {
        tamperReceiver?.let { runCatching { unregisterReceiver(it) } }
        runCatching { adbMonitor.stop() }
        unlockReceiver?.let { runCatching { unregisterReceiver(it) } }
        scope.cancel()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun createChannel() {
        // Required since API 26 or startForeground throws. Invisible in practice —
        // lock task hides the shade — so IMPORTANCE_LOW keeps it silent.
        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.service_channel_name),
            NotificationManager.IMPORTANCE_LOW,
        ).apply { setShowBadge(false) }
        (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
            .createNotificationChannel(channel)
    }

    private fun buildNotification(): Notification =
        NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(getString(R.string.service_notification_title))
            .setContentText(getString(R.string.service_notification_text))
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()

    private companion object {
        /** Spread over ten minutes after the quiet hours, so 25 screens do not ask at once. */
        const val INFO_STAGGER_MS = 10 * 60_000L
        const val TAG = "PlayerService"
        const val CHANNEL_ID = "playout"
        const val NOTIFICATION_ID = 1
        const val RECONCILE_WAIT_MS = 10 * 60_000L
        const val RECONCILE_POLL_MS = 5_000L
        const val LIVENESS_INTERVAL_MS = 60_000L
        const val PLAYBACK_ERROR_CLEAN_MS = 60 * 60_000L
        const val UPDATE_CHECK_AFTER_REBOOT_MS = 60_000L
        const val HARDWARE_EVERY_MS = 24 * 60 * 60_000L
        const val MEMORY_SAMPLE_EVERY = 5
    }
}
