package hu.receptor.player.devtools

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import hu.receptor.player.update.UpdateTrigger

/**
 * Runs an update check now. **Debug builds only** — this file lives in `src/debug`.
 *
 * Release units check on their own schedule; the point of this is a bench test, where waiting
 * hours for the next check would make every iteration of the updater a day long.
 */
class DevUpdateCheckReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_DEV_CHECK_UPDATE) return
        val updater = UpdateTrigger.coordinator
        if (updater == null) {
            Log.w(TAG, "No updater running: this build has no manifest URL, or the service is not up")
            return
        }
        updater.checkNow()
        Log.i(TAG, "Update check requested")
    }

    private companion object {
        const val TAG = "DevUpdateCheck"
        const val ACTION_DEV_CHECK_UPDATE = "hu.receptor.player.action.DEV_CHECK_UPDATE"
    }
}
