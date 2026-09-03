package hu.receptor.player.watchdog

import com.google.common.truth.Truth.assertThat
import hu.receptor.player.core.common.PlayerLog
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import androidx.test.core.app.ApplicationProvider
import java.util.Calendar
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
class ScheduledRestartTest {

    private fun restart(enabled: Boolean) = ScheduledRestart(
        ApplicationProvider.getApplicationContext(), PlayerLog.NoOp, enabled = enabled,
    )

    @Test fun `it is off unless deliberately enabled`() {
        // A restart that happens for no reason is a self-inflicted gap in delivery, and it
        // masks the very leak the memory monitor exists to surface.
        val off = restart(enabled = false)
        assertThat(off.shouldRestartProcess(localHour = 3, processUptimeMs = TimeUnit.DAYS.toMillis(7)))
            .isFalse()
        assertThat(off.shouldRebootDevice(3, Calendar.SUNDAY, TimeUnit.DAYS.toMillis(7))).isFalse()
    }

    @Test fun `when enabled it restarts in the small hours`() {
        val on = restart(enabled = true)
        assertThat(on.shouldRestartProcess(3, TimeUnit.DAYS.toMillis(1))).isTrue()
        // Not during the day, when someone might actually be looking at the screen.
        assertThat(on.shouldRestartProcess(14, TimeUnit.DAYS.toMillis(1))).isFalse()
    }

    @Test fun `a freshly restarted process does not immediately restart again`() {
        // Without an uptime floor, a box restarting at 03:00 qualifies again on its next
        // check — a restart loop that would blank the screen repeatedly all night.
        val on = restart(enabled = true)
        assertThat(on.shouldRestartProcess(3, processUptimeMs = TimeUnit.MINUTES.toMillis(5)))
            .isFalse()
    }

    @Test fun `the weekly reboot is weekly`() {
        val on = restart(enabled = true)
        assertThat(on.shouldRebootDevice(3, Calendar.SUNDAY, TimeUnit.DAYS.toMillis(7))).isTrue()
        assertThat(on.shouldRebootDevice(3, Calendar.WEDNESDAY, TimeUnit.DAYS.toMillis(7))).isFalse()
    }

    @Test fun `restarts are staggered so the fleet does not blank together`() {
        // Twenty-five screens going dark at once is a fleet outage, however brief.
        val on = restart(enabled = true)
        val offsets = (1..25).map { on.staggerMs("device-$it") }

        assertThat(offsets.distinct().size).isAtLeast(20)
        assertThat(offsets.all { it in 0 until TimeUnit.MINUTES.toMillis(30) }).isTrue()
        // Stable across reboots: a random offset would re-synchronise the fleet after any
        // event that restarted them all at once.
        assertThat(on.staggerMs("device-7")).isEqualTo(on.staggerMs("device-7"))
    }
}
