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
import hu.receptor.player.platform.DeviceStorage
import hu.receptor.player.config.PlayerConfigStore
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
            // Undo the maintenance window's HOME pointer at the stock launcher first, or two
            // persistent preferences would compete.
            otherHomePackages().forEach { dpm.clearPackagePersistentPreferredActivities(admin, it) }
            dpm.addPersistentPreferredActivity(
                admin, homeFilter(), ComponentName(context, KioskActivity::class.java)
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
        }
        // The time zone is fixed, not automatic: a Wi-Fi-only unit has no SIM to detect it
        // from, and the shipping RK3566 firmware came set to Asia/Shanghai — which put the
        // 03:00–05:00 self-update window at 20:00 Budapest time. Every screen is in Hungary.
        attempt("time zone") {
            dpm.setGlobalSetting(admin, Settings.Global.AUTO_TIME_ZONE, "0")
            dpm.setTimeZone(admin, FLEET_TIME_ZONE)
        }

        // Rotation is deliberately NOT set here. DevicePolicyManager.setSystemSetting
        // accepts only a small whitelist (screen brightness and screen-off timeout);
        // USER_ROTATION and ACCELEROMETER_ROTATION throw SecurityException, verified on
        // API 31. `provisioning/flotta.sh` switches the rotation sensor off via `settings
        // put`; the mounting orientation itself is left as the supplier set it (the demo
        // panel needs user_rotation=3 to stand upright). The Activity's
        // screenOrientation="nosensor" is the in-app half of the same guarantee.

        // Screen-off timeout IS on the permitted whitelist, and is a useful second layer
        // behind STAY_ON_WHILE_PLUGGED_IN.
        attempt("screen off timeout") {
            dpm.setSystemSetting(admin, Settings.System.SCREEN_OFF_TIMEOUT, MAX_TIMEOUT_MS)
        }

        // Note what is deliberately NOT here: DISALLOW_FACTORY_RESET.
        //
        // Lock task already makes Settings unreachable, so the restriction adds almost no
        // protection — while it removes the operator's simplest way to recover a unit,
        // leaving only a hardware key combo in recovery mode. On a totem screwed to a wall
        // that is a genuinely bad trade.
        val volume = runCatching { PlayerConfigStore(DeviceStorage.context(context)).audioVolumePercent }.getOrNull()
        RESTRICTIONS
            .filterNot { volume != null && it == UserManager.DISALLOW_ADJUST_VOLUME }
            .forEach { restriction ->
                attempt("user restriction $restriction") {
                    dpm.addUserRestriction(admin, restriction)
                }
            }
        applyAudio(volume)
        runCatching { PlayerConfigStore(DeviceStorage.context(context)).brightnessPercent }.getOrNull()
            ?.let(::applyBrightness)

        // A screen that reboots at 03:00 must come back to advertising, not to a lock
        // screen waiting for a human who is not there. Returns false — harmlessly — if a
        // secure credential (PIN, pattern, password) is set, because the platform will not
        // let a device owner bypass one. Fleet units are provisioned without a screen lock,
        // so this takes effect there; on a personal phone it will not, which is why a
        // rebooted test phone still shows the keyguard.
        attempt("disable keyguard") {
            val disabled = dpm.setKeyguardDisabled(admin, true)
            if (!disabled) {
                Log.w(
                    TAG,
                    "Keyguard could not be disabled — a secure lock credential is set. " +
                        "Remove the screen lock on fleet devices.",
                )
            }
        }

        // Suppress competing launchers.
        //
        // `addPersistentPreferredActivity` sets the HOME preference, and on stock Android
        // that is enough. On this fleet's likely vendors it is not: a vivo test device
        // reported our package as the resolved HOME while still showing its own launcher,
        // and refused the background activity start the service attempted. Hiding the
        // competition is the only thing that reliably leaves one candidate.
        //
        // Settings is never touched — it registers a HOME fallback, and hiding it would
        // remove the operator's own way back into the device.
        attempt("suppress competing launchers") { hideCompetingLaunchers() }
        attempt("suppress supplier players") { hideSupplierPlayers() }

        attempt("keep uninstalled packages") {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                dpm.setLockTaskFeatures(admin, DevicePolicyManager.LOCK_TASK_FEATURE_NONE)
            }
        }
    }

    /** Launcher packages we have hidden, so release can put them back exactly. */
    private fun competingLaunchers(): List<String> {
        val home = android.content.Intent(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_HOME)
        return context.packageManager
            .queryIntentActivities(home, android.content.pm.PackageManager.MATCH_ALL)
            .map { it.activityInfo.packageName }
            .distinct()
            .filterNot { it == context.packageName }
            .filterNot { it in NEVER_HIDE || it in settingsApps() }
    }

    /**
     * Whatever answers "open Settings" on this firmware.
     *
     * Asked rather than assumed: a phone's Settings is `com.android.settings`, but the
     * supplier's signage panel ships `com.android.tv.settings`, which also registers as a
     * launcher — so a fixed name would have hidden the operator's only way back into the
     * panel's own settings.
     */
    private fun settingsApps(): Set<String> =
        context.packageManager
            .queryIntentActivities(Intent(android.provider.Settings.ACTION_SETTINGS), android.content.pm.PackageManager.MATCH_ALL)
            .map { it.activityInfo.packageName }
            .toSet()

    private fun hideCompetingLaunchers() {
        competingLaunchers().forEach { pkg ->
            attempt("hide launcher $pkg") { dpm.setApplicationHidden(admin, pkg, true) }
        }
    }

    /**
     * Supplier players that take the screen by themselves (D47).
     *
     * On the supplier's demo panel the firmware itself starts Huidu's player a few seconds
     * after boot — from a root process, into an app running with the system uid — so it lands
     * on top of a locked kiosk for about four seconds on every power-up. Lock task cannot stop
     * a start from that high up; hiding the app can. Hidden, never removed: it stays installed
     * with its data and [releaseDeviceOwnership] restores it, because these panels may go back
     * to the supplier. Only the player is hidden — their background services appear to drive
     * the panel's controller, and the screen itself matters more than tidiness.
     */
    private fun hideSupplierPlayers() {
        SUPPLIER_PLAYERS.forEach { pkg ->
            attempt("hide supplier player $pkg") { dpm.setApplicationHidden(admin, pkg, true) }
        }
    }

    private fun restoreSupplierPlayers() {
        SUPPLIER_PLAYERS.forEach { pkg ->
            attempt("unhide supplier player $pkg") { dpm.setApplicationHidden(admin, pkg, false) }
        }
    }

    private fun restoreCompetingLaunchers() {
        // Query while still device owner, and unhide before ownership is relinquished —
        // afterwards we have no privilege to put anything back, and the operator would be
        // left with a device that has no launcher at all.
        val hidden = context.packageManager
            .queryIntentActivities(
                android.content.Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME),
                android.content.pm.PackageManager.MATCH_ALL or
                    android.content.pm.PackageManager.MATCH_UNINSTALLED_PACKAGES,
            )
            .map { it.activityInfo.packageName }
            .distinct()
            .filterNot { it == context.packageName }
        hidden.forEach { pkg ->
            attempt("unhide launcher $pkg") { dpm.setApplicationHidden(admin, pkg, false) }
        }
    }

    /**
     * Hands the device back.
     *
     * Every unit will eventually need this: returned from a site, repurposed, or simply
     * being taken out of the fleet. Without it the only route back to a normal Android
     * device is a hardware key combination in recovery mode, which on a wall-mounted totem
     * means taking it off the wall.
     *
     * Order matters. Ownership is relinquished **last**, because the calls before it all
     * require the privileges being given up — get it wrong and the device is left half
     * locked with nothing able to finish the job.
     */
    fun releaseDeviceOwnership(): Boolean {
        if (!isDeviceOwner) {
            Log.w(TAG, "Not device owner; nothing to release")
            return false
        }

        // First, and before ownership goes: a device with every launcher hidden and no
        // device owner to unhide them is a brick that needs a recovery-mode reset.
        attempt("restore launchers") { restoreCompetingLaunchers() }
        restoreSupplierPlayers()
        attempt("clear lock task packages") { dpm.setLockTaskPackages(admin, emptyArray()) }
        attempt("re-enable status bar") { dpm.setStatusBarDisabled(admin, false) }
        attempt("allow uninstall") {
            dpm.setUninstallBlocked(admin, context.packageName, false)
        }
        attempt("clear persistent HOME") { dpm.clearPackagePersistentPreferredActivities(admin, context.packageName) }
        RESTRICTIONS.forEach { restriction ->
            attempt("clear restriction $restriction") { dpm.clearUserRestriction(admin, restriction) }
        }
        attempt("restore screen timeout") {
            dpm.setSystemSetting(admin, Settings.System.SCREEN_OFF_TIMEOUT, DEFAULT_TIMEOUT_MS)
        }
        attempt("re-enable keyguard") { dpm.setKeyguardDisabled(admin, false) }
        attempt("restore stay-on") {
            dpm.setGlobalSetting(admin, Settings.Global.STAY_ON_WHILE_PLUGGED_IN, "0")
        }

        return try {
            // Deprecated since API 33, and kept deliberately. There is no direct
            // replacement for an app relinquishing its own device ownership: the API the
            // deprecation notice steers towards is wipeData(), which factory-resets the
            // device rather than releasing it. That would destroy the buffered
            // proof-of-play this app exists to protect, so do NOT "fix" this warning that
            // way. Verified working on API 31; revisit only if the fleet's OS changes.
            @Suppress("DEPRECATION")
            dpm.clearDeviceOwnerApp(context.packageName)
            Log.w(TAG, "Device ownership released; the app can now be uninstalled normally")
            true
        } catch (t: Throwable) {
            Log.e(TAG, "Failed to release device ownership", t)
            false
        }
    }

    /** Called from the Activity once it is resumed; safe to call repeatedly. */
    fun startLockTask(activity: Activity) {
        if (!isDeviceOwner) return
        // Without the allowlist, startLockTask silently degrades to screen pinning — which a
        // passer-by can exit. Never let the order in which policies were applied decide that.
        if (!dpm.isLockTaskPermitted(context.packageName)) {
            attempt("lock task packages") { dpm.setLockTaskPackages(admin, arrayOf(context.packageName)) }
        }
        attempt("start lock task") { activity.startLockTask() }
    }

    /**
     * Sound (D46). Silent by default; silent only where a screen is set to 0, which
     * needs nothing here: the volume restriction stops
     * passers-by changing the volume and, as a side effect, mutes the master volume. A screen
     * configured for sound drops that restriction, unmutes, and sets its level — re-asserted
     * every time policies are applied, so a stray remote press does not stick.
     */
    /**
     * Remote and panel volume keys work only in the maintenance window (operator rule,
     * 2026-10-22). A silent screen is opened at level 0, not at whatever the stream held,
     * so unlocking never makes it suddenly loud; the technician turns it up from there.
     */
    private fun allowVolumeKeys() {
        val stored = runCatching { PlayerConfigStore(DeviceStorage.context(context)).audioVolumePercent }.getOrNull()
        dpm.clearUserRestriction(admin, UserManager.DISALLOW_ADJUST_VOLUME)
        if (stored == null) {
            context.getSystemService(android.media.AudioManager::class.java)
                .setStreamVolume(android.media.AudioManager.STREAM_MUSIC, 0, 0)
        }
        dpm.setMasterVolumeMuted(admin, false)
    }

    /**
     * Keeps whatever level the technician left at the end of the maintenance window, for
     * good: called just before the kiosk re-locks, so [applyPolicies] then re-asserts the new
     * level instead of reverting it. All the way down is stored as silent.
     */
    fun keepMaintenanceVolume() {
        if (!isDeviceOwner) return
        attempt("keep maintenance volume") {
            val audio = context.getSystemService(android.media.AudioManager::class.java)
            val percent = AudioLevel.percent(
                audio.getStreamVolume(android.media.AudioManager.STREAM_MUSIC),
                audio.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC),
            )
            val store = PlayerConfigStore(DeviceStorage.context(context))
            if (percent != (store.audioVolumePercent ?: 0)) {
                store.audioVolumePercent = percent.takeIf { it > 0 }
                Log.i(TAG, "Volume set in the maintenance window kept: $percent%")
            }
        }
    }

    /**
     * Puts the volume back if something changed it while the kiosk is locked — the panel's own
     * buttons can reach the mixer through the firmware, past the Activity that swallows remote
     * keys. Cheap: one read, and a write only on a mismatch. Called from the one-minute tick.
     */
    fun enforceVolumeWhileLocked() {
        if (!isDeviceOwner) return
        val am = context.getSystemService(android.app.ActivityManager::class.java) ?: return
        if (am.lockTaskModeState != android.app.ActivityManager.LOCK_TASK_MODE_LOCKED) return
        attempt("enforce volume") {
            val stored = PlayerConfigStore(DeviceStorage.context(context)).audioVolumePercent ?: return@attempt
            val audio = context.getSystemService(android.media.AudioManager::class.java)
            val max = audio.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC)
            val want = AudioLevel.index(stored, max)
            if (audio.getStreamVolume(android.media.AudioManager.STREAM_MUSIC) != want) {
                audio.setStreamVolume(android.media.AudioManager.STREAM_MUSIC, want, 0)
                Log.w(TAG, "Volume changed while locked; restored to $stored%")
            }
        }
    }

    /**
     * Sets the backlight through the device-owner whitelist (brightness is on it), manual
     * mode first so a light sensor, if the panel has one, cannot drift it away again.
     */
    fun applyBrightness(percent: Int) {
        if (!isDeviceOwner) return
        attempt("brightness") {
            dpm.setSystemSetting(admin, Settings.System.SCREEN_BRIGHTNESS_MODE, "0")
            dpm.setSystemSetting(admin, Settings.System.SCREEN_BRIGHTNESS, BrightnessLevel.value(percent).toString())
        }
    }

    private fun applyAudio(percent: Int?) {
        if (percent == null) return
        attempt("allow volume") { dpm.clearUserRestriction(admin, UserManager.DISALLOW_ADJUST_VOLUME) }
        attempt("unmute master volume") { dpm.setMasterVolumeMuted(admin, false) }
        attempt("set volume") {
            val audio = context.getSystemService(android.media.AudioManager::class.java)
            val max = audio.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC)
            audio.setStreamVolume(android.media.AudioManager.STREAM_MUSIC, AudioLevel.index(percent, max), 0)
        }
    }

    /**
     * Opens the device up for the maintenance window.
     *
     * Stopping lock task is not enough to be useful: this app *is* the launcher, and the
     * vendor's one is hidden by policy, so Home leads straight back here and a technician has
     * nowhere to go. For the window, the vendor launcher comes back and our HOME preference
     * is dropped. Ownership is kept throughout — [applyPolicies] puts both back.
     */
    fun openForMaintenance() {
        if (!isDeviceOwner) return
        attempt("volume keys for maintenance") { allowVolumeKeys() }
        attempt("restore launchers for maintenance") { restoreCompetingLaunchers() }
        attempt("drop HOME preference") {
            dpm.clearPackagePersistentPreferredActivities(admin, context.packageName)
        }
        // Dropping our preference is not enough on Android 10+: HOME is a role, and this app
        // holds it, so Home led straight back to the kiosk (seen on the Android 11 units; the
        // Android 9 demo panel has no roles). Point HOME at the stock launcher for the window;
        // applyPolicies() takes it back at re-lock.
        attempt("HOME to the stock launcher for maintenance") {
            val launcher = homeActivities()
                .firstOrNull { it.packageName != context.packageName && it.packageName != SETTINGS_PACKAGE }
            if (launcher != null) {
                dpm.addPersistentPreferredActivity(
                    admin, homeFilter(), ComponentName(launcher.packageName, launcher.name)
                )
            }
        }
    }

    private fun homeFilter() = IntentFilter(Intent.ACTION_MAIN).apply {
        addCategory(Intent.CATEGORY_HOME)
        addCategory(Intent.CATEGORY_DEFAULT)
    }

    private fun homeActivities(): List<android.content.pm.ActivityInfo> =
        context.packageManager.queryIntentActivities(
            Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME),
            android.content.pm.PackageManager.MATCH_ALL,
        ).map { it.activityInfo }

    private fun otherHomePackages(): List<String> =
        homeActivities().map { it.packageName }.distinct().filterNot { it == context.packageName }

    /**
     * Steps out of lock task so a technician can reach Settings or answer the adb prompt.
     *
     * Device ownership is kept: this is a five-minute door, not a decommissioning. The
     * Activity re-locks on its own, so a technician who walks away cannot leave a totem open.
     */
    fun suspendLockTask(activity: Activity) {
        attempt("stop lock task") { activity.stopLockTask() }
    }

    private inline fun attempt(what: String, block: () -> Unit) {
        try {
            block()
        } catch (t: Throwable) {
            // Never fatal. A policy that a given AOSP build refuses must not stop playout.
            Log.w(TAG, "Kiosk policy failed: $what", t)
        }
    }

    internal companion object {
        /** Every unit in the fleet is in Hungary. */
        const val FLEET_TIME_ZONE = "Europe/Budapest"
        const val SETTINGS_PACKAGE = "com.android.settings"
        const val TAG = "KioskController"

        /** Applied on provisioning, cleared on release. Kept in one place so they match. */
        val RESTRICTIONS = listOf(
            UserManager.DISALLOW_SAFE_BOOT,
            UserManager.DISALLOW_ADD_USER,
            UserManager.DISALLOW_MOUNT_PHYSICAL_MEDIA,
            UserManager.DISALLOW_ADJUST_VOLUME,
            // A public screen has no use for Bluetooth, and a radio anyone in range can pair
            // with is an open door. The restriction also switches it off — the only way to do
            // that on Android 9, where the shell has no Bluetooth command. Lifted on release.
            UserManager.DISALLOW_BLUETOOTH,
        )

        const val DEFAULT_TIMEOUT_MS = "120000"

        /**
         * Never hidden. Settings registers a HOME fallback, and hiding it would take away
         * the operator's own route back into the device.
         */
        val NEVER_HIDE = setOf("com.android.settings", "com.android.tv.settings")

        /** Signage players known to take the screen on their own. Extend per supplier. */
        val SUPPLIER_PLAYERS = listOf("cn.huidu.lcd.player")
        const val MAX_TIMEOUT_MS = "2147483647"

        /** BATTERY_PLUGGED_AC or USB or WIRELESS. */
        const val ALL_PLUG_TYPES = 1 or 2 or 4
    }
}
