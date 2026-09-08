package hu.receptor.player.provisioning

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.util.Log
import hu.receptor.player.config.PlayerConfigStore
import hu.receptor.player.platform.DeviceStorage

/**
 * Receives the server URL and the single-use registration token from the provisioning
 * script (`provisioning/beallitas.sh`), so nothing has to be typed on a mounted totem
 * that has no keyboard.
 *
 * It is exported because `adb shell am broadcast` runs as the shell UID and cannot reach
 * a private component. Three things keep that acceptable:
 *
 *  1. it refuses to act on an already-provisioned unit, so it cannot repoint a live
 *     screen at another server;
 *  2. it disables itself permanently once it has accepted data, so the attack surface
 *     exists only in the minutes between install and provisioning;
 *  3. the registration token it carries is single-use and expires in 7 days — redeeming
 *     it is what the server's `409 already consumed` exists for.
 */
class ProvisioningReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_PROVISION) return

        val serverUrl = intent.getStringExtra(EXTRA_SERVER_URL)
        val token = intent.getStringExtra(EXTRA_TOKEN)
        if (serverUrl.isNullOrBlank() || token.isNullOrBlank()) {
            Log.w(TAG, "Provisioning broadcast ignored: serverUrl or token missing")
            return
        }

        // Device-protected, so it is the same store the service reads before unlock.
        val store = PlayerConfigStore(DeviceStorage.context(context))
        if (!store.acceptProvisioning(serverUrl, token)) {
            Log.w(TAG, "Provisioning broadcast ignored: unit already provisioned")
            return
        }

        Log.i(TAG, "Provisioned for $serverUrl")
        disableSelf(context)
    }

    private fun disableSelf(context: Context) {
        context.packageManager.setComponentEnabledSetting(
            android.content.ComponentName(context, ProvisioningReceiver::class.java),
            PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
            PackageManager.DONT_KILL_APP
        )
    }

    companion object {
        private const val TAG = "Provisioning"
        const val ACTION_PROVISION = "hu.receptor.player.action.PROVISION"
        const val EXTRA_SERVER_URL = "serverUrl"
        const val EXTRA_TOKEN = "token"
    }
}
