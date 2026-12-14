package hu.receptor.player.admin

import android.app.admin.DeviceAdminReceiver
import android.content.ComponentName
import android.content.Context
import android.util.Log
import hu.receptor.player.kiosk.KioskActivity
import hu.receptor.player.kiosk.KioskController

/**
 * Device owner receiver. Bound once at provisioning time by
 * `dpm set-device-owner hu.receptor.player/.admin.PlayerDeviceAdminReceiver`
 * on a freshly factory-reset device, before any account is added.
 */
class PlayerDeviceAdminReceiver : DeviceAdminReceiver() {

    /**
     * Applies the kiosk the moment ownership is granted.
     *
     * The service applies policies once, at startup — and when provisioning installs the app
     * first and grants ownership second, the service has already started without it. The
     * unit then stood unlocked, with the vendor launcher visible, until something rebooted
     * it (D36 addendum). Applying here closes that gap for every unit the fleet script sets
     * up, without a reboot.
     */
    override fun onEnabled(context: Context, intent: android.content.Intent) {
        Log.i(TAG, "Device admin enabled; applying kiosk policies")
        KioskController(context).applyPolicies()
        // A device owner is exempt from the background-activity-start limits, so the player
        // can bring itself forward and enter lock task straight away.
        runCatching {
            context.startActivity(
                android.content.Intent(context, KioskActivity::class.java)
                    .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
            )
        }.onFailure { Log.w(TAG, "Could not bring playout forward", it) }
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
