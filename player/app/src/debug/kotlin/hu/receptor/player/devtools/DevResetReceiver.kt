package hu.receptor.player.devtools

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.util.Log
import hu.receptor.player.config.PlayerConfigStore

/**
 * Clears provisioning so a bench unit can be set up again. **Debug builds only** — this
 * file lives in `src/debug`, so it does not exist in a release APK.
 *
 * It is needed because a device-owner package refuses `adb uninstall`
 * (`DELETE_FAILED_APP_PINNED`) *and* `pm clear`, and `dpm remove-active-admin` only works
 * for `testOnly` apps. Without this, every re-test of the provisioning flow would need a
 * full emulator wipe.
 *
 * Deliberately not available in release: in production, re-provisioning in place is exactly
 * what the guard in PlayerConfigStore is there to prevent.
 */
class DevResetReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_DEV_RESET) return

        PlayerConfigStore(context).resetProvisioning()

        // ProvisioningReceiver disabled itself after the last successful setup; bring it
        // back so the next provisioning broadcast is accepted.
        context.packageManager.setComponentEnabledSetting(
            ComponentName(context, "hu.receptor.player.provisioning.ProvisioningReceiver"),
            PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
            PackageManager.DONT_KILL_APP,
        )
        Log.w(TAG, "Provisioning reset (debug build)")
    }

    private companion object {
        const val TAG = "DevReset"
        const val ACTION_DEV_RESET = "hu.receptor.player.action.DEV_RESET"
    }
}
