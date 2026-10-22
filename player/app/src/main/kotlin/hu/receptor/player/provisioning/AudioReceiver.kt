package hu.receptor.player.provisioning

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import hu.receptor.player.config.PlayerConfigStore
import hu.receptor.player.kiosk.KioskController
import hu.receptor.player.platform.DeviceStorage
import hu.receptor.player.playout.PlayoutController

/**
 * Turns a screen's sound on at a level, or off (D46).
 *
 * `--ei volume 0..100`, where 0 is silent; an unconfigured unit plays at 100. Exported for adb like
 * the other provisioning receivers; a screen in a public place should not get louder by any
 * route a passer-by can reach, and adb is not one.
 */
class AudioReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_SET_AUDIO) return
        val volume = intent.getIntExtra(EXTRA_VOLUME, -1)
        if (volume !in 0..100) {
            Log.w(TAG, "Refused: volume must be 0-100")
            resultCode = RESULT_INVALID
            return
        }
        PlayerConfigStore(DeviceStorage.context(context)).audioVolumePercent = volume.takeIf { it > 0 }
        KioskController(context).applyPolicies()
        PlayoutController.setAudible(volume > 0)
        Log.i(TAG, if (volume > 0) "Sound on at $volume%" else "Sound off")
        resultCode = RESULT_SET
    }

    companion object {
        private const val TAG = "AudioReceiver"
        const val ACTION_SET_AUDIO = "hu.receptor.player.action.SET_AUDIO"
        const val EXTRA_VOLUME = "volume"
        const val RESULT_SET = 1
        const val RESULT_INVALID = 2
    }
}
