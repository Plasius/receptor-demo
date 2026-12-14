package hu.receptor.player.watchdog

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import hu.receptor.player.platform.DeviceStorage
import hu.receptor.player.service.PlayerService

/**
 * Layer 3b: the same liveness check, on a completely different scheduling mechanism.
 *
 * Duplicating the check is deliberate. JobScheduler — which WorkManager sits on — is
 * genuinely unreliable on some AOSP builds: vendor power management can starve it
 * indefinitely, and this fleet runs firmware nobody here controls. Two independent
 * schedulers means one vendor's idea of battery optimisation cannot silence both.
 *
 * `setExactAndAllowWhileIdle` is appropriate here rather than greedy: it fires a handful of
 * times an hour at most, on a permanently mains-powered device.
 */
class AlarmWatchdog(private val context: Context) {

    fun schedule() {
        val manager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val next = System.currentTimeMillis() + INTERVAL_MS
        runCatching {
            manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pendingIntent())
        }
    }

    private fun pendingIntent(): PendingIntent = PendingIntent.getBroadcast(
        context,
        REQUEST_CODE,
        Intent(context, AlarmWatchdogReceiver::class.java),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    private companion object {
        const val REQUEST_CODE = 4711
        const val INTERVAL_MS = 15 * 60_000L
    }
}

/**
 * Receives the alarm, checks liveness, and re-arms.
 *
 * Re-arming from inside the receiver is what makes a one-shot exact alarm into a repeating
 * one. Inexact repeating alarms are subject to the same batching this is trying to route
 * around.
 */
class AlarmWatchdogReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        // onReceive must return in microseconds — anything slower risks an ANR — so this
        // does nothing but check a timestamp and hand off.
        if (ServiceLiveness(DeviceStorage.context(context)).isStale(System.currentTimeMillis())) {
            runCatching {
                context.startForegroundService(Intent(context, PlayerService::class.java))
            }
        }
        AlarmWatchdog(context).schedule()
    }
}
