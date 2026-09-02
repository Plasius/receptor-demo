package hu.receptor.player.kiosk

import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.UserManager
import android.provider.Settings
import android.util.Log
import hu.receptor.player.admin.PlayerDeviceAdminReceiver

/**
 * Applies every device-owner policy the fleet depends on.
 *
 * All of it is best-effort by design: a development build running without device owner
 * must still start and play. Each policy is attempted independently so one unsupported
 * call on an odd AOSP build cannot take the rest down with it — a crash here would mean
 * a screen stuck at boot, which costs a site visit.
 */
class KioskController(private val context: Context) {

    private val dpm =
        context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
    private val admin: ComponentName = PlayerDeviceAdminReceiver.componentName(context)

    val isDeviceOwner: Boolean get() = dpm.isDeviceOwnerApp(context.packageName)

    /** Applied once per process start, from the Activity. */
    fun applyPolicies() {
        if (!isDeviceOwner) {
            Log.w(TAG, "Not device owner — kiosk policies skipped (development build?)")
            return
        }

        attempt("lock task packages") {
            dpm.setLockTaskPackages(admin, arrayOf(context.packageName))
        }
        attempt("persistent HOME") {
            val filter = IntentFilter(Intent.ACTION_MAIN).apply {
                addCategory(Intent.CATEGORY_HOME)
                addCategory(Intent.CATEGORY_DEFAULT)
            }
            dpm.addPersistentPreferredActivity(
                admin, filter, ComponentName(context, KioskActivity::class.java)
            )
        }
        attempt("status bar disabled") { dpm.setStatusBarDisabled(admin, true) }
        attempt("uninstall blocked") {
            dpm.setUninstallBlocked(admin, context.packageName, true)
        }

        // Screen must never sleep. STAY_ON_WHILE_PLUGGED_IN covers the OS side;
        // keepScreenOn in the layout is the second, independent layer.
        attempt("stay on while plugged in") {
            dpm.setGlobalSetting(
                admin,
                Settings.Global.STAY_ON_WHILE_PLUGGED_IN,
                ALL_PLUG_TYPES.toString()
            )
        }

        // Clock correctness is load-bearing for play-log evidence (FM-30). Forcing
        // automatic time makes the client-side offset correction a no-op safety net
        // rather than the mechanism the billing evidence depends on.
        attempt("automatic time") {
            dpm.setGlobalSetting(admin, Settings.Global.AUTO_TIME, "1")
            dpm.setGlobalSetting(admin, Settings.Global.AUTO_TIME_ZONE, "1")
        }

        // Rotation is deliberately NOT set here. DevicePolicyManager.setSystemSetting
        // accepts only a small whitelist (screen brightness and screen-off timeout);
        // USER_ROTATION and ACCELEROMETER_ROTATION throw SecurityException, verified on
        // API 31. They are pinned by `provisioning/beallitas.sh` via `settings put`
        // instead, which is a provisioning-time constant anyway. The Activity's
        // screenOrientation="nosensor" is the in-app half of the same guarantee.

        // Screen-off timeout IS on the permitted whitelist, and is a useful second layer
        // behind STAY_ON_WHILE_PLUGGED_IN.
        attempt("screen off timeout") {
            dpm.setSystemSetting(admin, Settings.System.SCREEN_OFF_TIMEOUT, MAX_TIMEOUT_MS)
        }

        listOf(
            UserManager.DISALLOW_SAFE_BOOT,
            UserManager.DISALLOW_FACTORY_RESET,
            UserManager.DISALLOW_ADD_USER,
            UserManager.DISALLOW_MOUNT_PHYSICAL_MEDIA,
            UserManager.DISALLOW_ADJUST_VOLUME,
        ).forEach { restriction ->
            attempt("user restriction $restriction") {
                dpm.addUserRestriction(admin, restriction)
            }
        }

        attempt("keep uninstalled packages") {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                dpm.setLockTaskFeatures(admin, DevicePolicyManager.LOCK_TASK_FEATURE_NONE)
            }
        }
    }

    /** Called from the Activity once it is resumed; safe to call repeatedly. */
    fun startLockTask(activity: Activity) {
        if (!isDeviceOwner) return
        attempt("start lock task") { activity.startLockTask() }
    }

    private inline fun attempt(what: String, block: () -> Unit) {
        try {
            block()
        } catch (t: Throwable) {
            // Never fatal. A policy that a given AOSP build refuses must not stop playout.
            Log.w(TAG, "Kiosk policy failed: $what", t)
        }
    }

    private companion object {
        const val TAG = "KioskController"
        const val MAX_TIMEOUT_MS = "2147483647"

        /** BATTERY_PLUGGED_AC or USB or WIRELESS. */
        const val ALL_PLUG_TYPES = 1 or 2 or 4
    }
}
