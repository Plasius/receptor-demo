package hu.receptor.player.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.IBinder
import androidx.core.app.NotificationCompat
import dagger.hilt.android.AndroidEntryPoint
import hu.receptor.player.R
import hu.receptor.player.config.PlayerConfigStore
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.time.ClockOffsetTracker
import hu.receptor.player.core.time.WallClock
import hu.receptor.player.data.network.DeviceSecretStore
import hu.receptor.player.feature.sync.ApiSource
import hu.receptor.player.di.RawWallClock
import hu.receptor.player.feature.sync.DeviceTelemetryProvider
import hu.receptor.player.feature.sync.PlayerStatusSource
import hu.receptor.player.feature.sync.RegistrationManager
import hu.receptor.player.feature.sync.SyncCoordinator
import hu.receptor.player.kiosk.KioskController
import hu.receptor.player.status.PlayerStatus
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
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
    @Inject lateinit var config: PlayerConfigStore
    @Inject lateinit var secrets: DeviceSecretStore
    @Inject lateinit var telemetry: DeviceTelemetryProvider
    @Inject lateinit var hardware: RegistrationManager.HardwareInfo
    @Inject lateinit var offsetTracker: ClockOffsetTracker
    @Inject @RawWallClock lateinit var wallClock: WallClock
    /** Resolves the client lazily; null until a technician has provisioned a server URL. */
    @Inject lateinit var apiSource: ApiSource

    private val scope = CoroutineScope(SupervisorJob())

    override fun onCreate() {
        super.onCreate()
        createChannel()
        startForeground(NOTIFICATION_ID, buildNotification())

        // Applied here rather than in the Activity: the service starts on boot, from
        // Application.onCreate and from the device-admin receiver, so it is the earliest
        // point at which the policies can be asserted — including the persistent HOME
        // registration that brings the Activity up in the first place.
        KioskController(this).applyPolicies()

        startSync()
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
            secrets = secrets,
            tokenSource = object : RegistrationManager.RegistrationTokenSource {
                override fun registrationToken() = config.registrationToken
                override fun clearRegistrationToken() = config.clearRegistrationToken()
            },
            telemetry = telemetry,
            hardware = hardware,
            log = log,
        )

        val coordinator = SyncCoordinator(
            apiSource = apiSource,
            secrets = secrets,
            registration = registration,
            telemetry = telemetry,
            status = statusSource,
            offsetTracker = offsetTracker,
            wallClock = wallClock,
            log = log,
        )
        PlayerStatus.observe(coordinator.state, scope)
        coordinator.start(scope)
        log.i(TAG, "Sync started (server=${config.serverUrl ?: "pending provisioning"})")
    }

    /**
     * What the heartbeat reports about playout. Phase 3 and 4 fill these in; until then the
     * honest answers are "no loop" and "nothing buffered".
     */
    private val statusSource = object : PlayerStatusSource {
        override fun activePlaylistVersion(): String? = PlayerStatus.activePlaylistVersion
        override fun lastPlaybackError(): String? = PlayerStatus.lastPlaybackError
        override fun pendingPlayLogHours(): Int = PlayerStatus.pendingPlayLogHours
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY

    override fun onTaskRemoved(rootIntent: Intent?) {
        startForegroundService(Intent(this, PlayerService::class.java))
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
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
        const val TAG = "PlayerService"
        const val CHANNEL_ID = "playout"
        const val NOTIFICATION_ID = 1
    }
}
