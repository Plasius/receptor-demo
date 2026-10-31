package hu.receptor.player.watchdog

import android.app.admin.DevicePolicyManager
import android.content.Context
import hu.receptor.player.admin.PlayerDeviceAdminReceiver
import hu.receptor.player.core.common.FleetStagger
import hu.receptor.player.core.common.PlayerLog
import java.util.concurrent.TimeUnit

/**
 * A daily device reboot at 04:30 Budapest time (operator decision, 2026-10-30).
 *
 * On a fleet nobody can physically reach, running firmware nobody here controls, one reboot
 * a night costs about a minute of black and clears every slow failure that testing did not
 * find — a leak, a wedged Wi-Fi stack or decoder. Not at midnight: campaigns and pre-loaded
 * future loops switch at 00:00, and a black screen must not land on the switch.
 *
 * 04:30 is after the update installs (03:00–04:00, staggered), so a reboot never cuts one
 * short. Each unit takes its own minute in the following [STAGGER_MIN] minutes, so the fleet
 * never blanks together; the minute is derived from the device id, so it is the same every
 * night. A unit that misses its minute (busy, clock not yet right) still reboots until 05:30.
 */
class ScheduledRestart(
    private val context: Context,
    private val log: PlayerLog,
) {

    /**
     * Whether to reboot now, given the local minute of the day and the device uptime.
     *
     * The uptime floor is what stops a reboot loop: a unit back up at 04:33 does not qualify
     * again on its next tick, and one that rebooted for any other reason in the night (power
     * cut, update) is spared a second gap.
     */
    fun shouldReboot(localMinuteOfDay: Int, deviceUptimeMs: Long, deviceId: String?): Boolean {
        val due = REBOOT_MINUTE + TimeUnit.MILLISECONDS.toMinutes(staggerMs(deviceId)).toInt()
        if (localMinuteOfDay !in due until REBOOT_MINUTE + WINDOW_MIN) return false
        return deviceUptimeMs > MIN_UPTIME_MS
    }

    fun staggerMs(deviceId: String?): Long =
        FleetStagger.offsetMs(deviceId, TimeUnit.MINUTES.toMillis(STAGGER_MIN))

    /**
     * A full device reboot, available only as device owner. Also the remote `reboot` command.
     *
     * On its own thread because the call can block its caller until the device goes down. On the
     * main thread (the stall reboot, called from a slot deadline) that would stop the shutdown
     * broadcast reaching [hu.receptor.player.security.TamperLog], and the reboot would be logged
     * as a power loss (DEMO-07-3, 2026-10-31).
     */
    fun rebootDevice(reason: String) {
        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        Thread({
            runCatching {
                log.w(TAG, reason)
                dpm.reboot(PlayerDeviceAdminReceiver.componentName(context))
            }.onFailure { log.e(TAG, "Reboot refused", it) }
        }, "device-reboot").start()
    }

    internal companion object {
        const val TAG = "ScheduledRestart"
        const val REBOOT_MINUTE = 4 * 60 + 30
        const val STAGGER_MIN = 20L
        const val WINDOW_MIN = 60
        val MIN_UPTIME_MS = TimeUnit.HOURS.toMillis(6)
    }
}
