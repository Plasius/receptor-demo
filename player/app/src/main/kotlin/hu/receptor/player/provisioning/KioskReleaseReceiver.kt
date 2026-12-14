package hu.receptor.player.provisioning

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import hu.receptor.player.kiosk.KioskController

/**
 * Hands the device back, so it can become an ordinary Android device again.
 *
 * Present in **release builds too**, unlike the debug-only reset receiver, because
 * decommissioning is a real lifecycle event rather than a development convenience: a unit
 * gets returned, replaced, repurposed, or sold. Without this the only route back is a
 * hardware key combination in recovery mode, which on a totem screwed to a wall means
 * taking it off the wall first.
 *
 * The exposure is small and worth the trade. It requires adb access to a device you are
 * physically holding, it only works while the app *is* device owner, and the worst outcome
 * is that the app stops controlling the device — a loss of control, not a takeover. Weighed
 * against stranding a unit permanently, that is the right way round.
 *
 * After this runs, `adb uninstall hu.receptor.player` works normally.
 */
class KioskReleaseReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_RELEASE) return

        val released = KioskController(context).releaseDeviceOwnership()
        // The result goes to the broadcast result code so the calling script can report
        // honestly rather than assuming it worked.
        resultCode = if (released) RESULT_RELEASED else RESULT_NOT_OWNER
        Log.w(TAG, if (released) "Kiosk released" else "Kiosk release failed or not device owner")
    }

    companion object {
        private const val TAG = "KioskRelease"
        const val ACTION_RELEASE = "hu.receptor.player.action.RELEASE_KIOSK"
        const val RESULT_RELEASED = 1
        const val RESULT_NOT_OWNER = 2
    }
}
