package hu.receptor.player.devtools

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.util.Log
import hu.receptor.player.config.PlayerConfigStore
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.platform.DeviceStorage
import hu.receptor.player.platform.EncryptedDeviceSecretStore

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

        val storage = DeviceStorage.context(context)
        PlayerConfigStore(storage).resetProvisioning()

        // The device secret lives in a separate encrypted store, and clearing only the
        // config left a stale secret behind: the app then presented it, collected a 401,
        // cleared it, and re-registered. That recovered — which is the right production
        // behaviour for a revoked credential — but it made every bench re-provision start
        // with a burst of authentication errors that looked like a real fault.
        EncryptedDeviceSecretStore(storage, PlayerLog.NoOp).clear()

        // ProvisioningReceiver disabled itself after the last successful setup; bring it
        // back so the next provisioning broadcast is accepted.
        context.packageManager.setComponentEnabledSetting(
            ComponentName(context, "hu.receptor.player.provisioning.ProvisioningReceiver"),
            PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
            PackageManager.DONT_KILL_APP,
        )
        Log.w(TAG, "Provisioning reset (debug build); restarting process")

        // Restart rather than merely clearing the files. The running process holds the
        // device secret in memory — read once at startup, deliberately, because the
        // keystore is slow — so a file-level wipe leaves it presenting a stale credential
        // and collecting 401s until it re-registers. It self-heals, but the noise looks
        // exactly like a real fault. The HOME registration brings the app straight back.
        Runtime.getRuntime().exit(0)
    }

    private companion object {
        const val TAG = "DevReset"
        const val ACTION_DEV_RESET = "hu.receptor.player.action.DEV_RESET"
    }
}
