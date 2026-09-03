package hu.receptor.player.watchdog

import android.app.admin.DevicePolicyManager
import android.content.Context
import hu.receptor.player.admin.PlayerDeviceAdminReceiver
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.feature.sync.FleetStagger
import java.util.concurrent.TimeUnit

/**
 * Prophylactic restarts, built but **disabled by default**.
 *
 * The argument for them: on a fleet of 25 boxes nobody can physically reach, running
 * firmware nobody here controls, a nightly process restart costs a few seconds of black —
 * about 0.007% of a week — and immunises against every slow leak that was not found in
 * testing. That is cheap insurance.
 *
 * The argument against turning it on now: a restart that happens for no reason is a
 * self-inflicted gap in delivery, and it masks exactly the leak the memory monitor is trying
 * to surface. Fixing a leak is better than sweeping it up nightly.
 *
 * So the mechanism exists and is tested, and the decision to enable it is left to what the
 * pilot actually shows. Enable it if the memory trend justifies it, not pre-emptively.
 */
class ScheduledRestart(
    private val context: Context,
    private val log: PlayerLog,
    private val enabled: Boolean = false,
) {

    /**
     * Whether a restart is due, given the local hour and how long the process has been up.
     *
     * The uptime floor stops a restart loop: without it, a box restarting at 03:00 would
     * immediately qualify again on its next check.
     */
    fun shouldRestartProcess(localHour: Int, processUptimeMs: Long): Boolean {
        if (!enabled) return false
        if (localHour != RESTART_HOUR) return false
        return processUptimeMs > MIN_UPTIME_BEFORE_RESTART_MS
    }

    fun shouldRebootDevice(localHour: Int, dayOfWeek: Int, deviceUptimeMs: Long): Boolean {
        if (!enabled) return false
        if (dayOfWeek != REBOOT_DAY || localHour != RESTART_HOUR) return false
        return deviceUptimeMs > TimeUnit.DAYS.toMillis(2)
    }

    /**
     * Per-device delay inside the restart hour.
     *
     * Twenty-five screens going dark simultaneously is a fleet outage, however brief.
     * Staggered, it is 25 individually unnoticeable gaps.
     */
    fun staggerMs(deviceId: String?): Long =
        FleetStagger.offsetMs(deviceId, TimeUnit.MINUTES.toMillis(30))

    /** Exits the process. The HOME registration brings it straight back. */
    fun restartProcess() {
        log.w(TAG, "Scheduled process restart")
        Runtime.getRuntime().exit(0)
    }

    /** A full device reboot, available only as device owner. */
    fun rebootDevice() {
        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        runCatching {
            log.w(TAG, "Scheduled device reboot")
            dpm.reboot(PlayerDeviceAdminReceiver.componentName(context))
        }.onFailure { log.e(TAG, "Reboot refused", it) }
    }

    private companion object {
        const val TAG = "ScheduledRestart"
        const val RESTART_HOUR = 3
        const val REBOOT_DAY = java.util.Calendar.SUNDAY
        const val MIN_UPTIME_BEFORE_RESTART_MS = 6 * 60 * 60_000L
    }
}
