package hu.receptor.player.update

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import hu.receptor.player.service.PlayerService

/**
 * Restarts playout in the new build the moment a self-update has replaced the old one.
 *
 * The HOME registration would bring the Activity back eventually; this makes it immediate,
 * and it starts the service first — which re-applies the kiosk policies as device owner, so
 * the unit comes back locked rather than merely pinned.
 */
class PackageReplacedReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        context.startForegroundService(Intent(context, PlayerService::class.java))
    }
}
