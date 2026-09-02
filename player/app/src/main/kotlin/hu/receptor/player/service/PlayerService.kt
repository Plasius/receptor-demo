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
import hu.receptor.player.kiosk.KioskController

/**
 * Long-lived foreground service. From Phase 1 it owns the three sync loops
 * (heartbeat 60s, playlist 300s, playlog hourly), each honouring the server-supplied
 * interval rather than a hardcoded one.
 *
 * WorkManager cannot express any of those cadences — its minimum periodic interval is
 * 15 minutes — so it appears only as a watchdog that restarts this service.
 */
@AndroidEntryPoint
class PlayerService : Service() {

    override fun onCreate() {
        super.onCreate()
        createChannel()
        startForeground(NOTIFICATION_ID, buildNotification())

        // Applied here rather than in the Activity: the service starts on boot, from
        // Application.onCreate and from the device-admin receiver, so it is the earliest
        // point at which the policies can be asserted — including the persistent HOME
        // registration that brings the Activity up in the first place.
        KioskController(this).applyPolicies()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // START_STICKY: if the system kills us for memory, bring the service back.
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Belt and braces: ask to be restarted if the task is swiped away.
        startForegroundService(Intent(this, PlayerService::class.java))
        super.onTaskRemoved(rootIntent)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun createChannel() {
        // Required since API 26 or startForeground throws. Invisible in practice —
        // lock task hides the shade — so IMPORTANCE_LOW keeps it silent.
        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.service_channel_name),
            NotificationManager.IMPORTANCE_LOW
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
        const val CHANNEL_ID = "playout"
        const val NOTIFICATION_ID = 1
    }
}
