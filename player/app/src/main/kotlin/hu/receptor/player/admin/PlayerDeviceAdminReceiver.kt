package hu.receptor.player.admin

import android.app.admin.DeviceAdminReceiver
import android.content.ComponentName
import android.content.Context
import android.util.Log

/**
 * Device owner receiver. Bound once at provisioning time by
 * `dpm set-device-owner hu.receptor.player/.admin.PlayerDeviceAdminReceiver`
 * on a freshly factory-reset device, before any account is added.
 */
class PlayerDeviceAdminReceiver : DeviceAdminReceiver() {

    override fun onEnabled(context: Context, intent: android.content.Intent) {
        Log.i(TAG, "Device admin enabled")
    }

    override fun onDisabled(context: Context, intent: android.content.Intent) {
        // Reaching here means the fleet lost control of this unit; it needs re-provisioning.
        Log.w(TAG, "Device admin DISABLED — unit requires re-provisioning")
    }

    companion object {
        private const val TAG = "PlayerDeviceAdmin"

        fun componentName(context: Context): ComponentName =
            ComponentName(context.applicationContext, PlayerDeviceAdminReceiver::class.java)
    }
}
