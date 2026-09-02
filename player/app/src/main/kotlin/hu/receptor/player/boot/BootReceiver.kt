package hu.receptor.player.boot

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import hu.receptor.player.service.PlayerService

/**
 * Starts the foreground service at boot — and nothing else.
 *
 * It deliberately does not start the Activity: API 30 restricts background activity
 * starts. The Activity comes up because it is the persistent preferred HOME activity,
 * which also makes the system relaunch it whenever the process dies.
 *
 * onReceive must return in microseconds; anything slower risks an ANR at boot, when the
 * device is at its busiest.
 */
class BootReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_LOCKED_BOOT_COMPLETED ->
                context.startForegroundService(Intent(context, PlayerService::class.java))
        }
    }
}
