package hu.receptor.player.watchdog

import com.google.common.truth.Truth.assertThat
import hu.receptor.player.core.common.PlayerLog
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import androidx.test.core.app.ApplicationProvider
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
class ScheduledRestartTest {

    private val restart = ScheduledRestart(ApplicationProvider.getApplicationContext(), PlayerLog.NoOp)
    private val day = TimeUnit.DAYS.toMillis(1)

    private fun at(h: Int, m: Int) = h * 60 + m
    private fun dueMinute(id: String) =
        ScheduledRestart.REBOOT_MINUTE + TimeUnit.MILLISECONDS.toMinutes(restart.staggerMs(id)).toInt()

    @Test fun `it reboots from its own minute after 04 30 until 05 30`() {
        val due = dueMinute("DEMO-11-1")
        assertThat(restart.shouldReboot(due - 1, day, "DEMO-11-1")).isFalse()
        assertThat(restart.shouldReboot(due, day, "DEMO-11-1")).isTrue()
        assertThat(restart.shouldReboot(at(5, 29), day, "DEMO-11-1")).isTrue()
        assertThat(restart.shouldReboot(at(5, 30), day, "DEMO-11-1")).isFalse()
    }

    @Test fun `never at midnight or during the day`() {
        // Campaigns and pre-loaded future loops switch at 00:00.
        assertThat(restart.shouldReboot(at(0, 0), day, "DEMO-11-1")).isFalse()
        assertThat(restart.shouldReboot(at(14, 0), day, "DEMO-11-1")).isFalse()
    }

    @Test fun `a unit that has just come back up does not reboot again`() {
        // Without an uptime floor the unit qualifies again on its next tick — a reboot loop
        // blanking the screen all through the window.
        assertThat(restart.shouldReboot(at(5, 0), TimeUnit.MINUTES.toMillis(3), "DEMO-11-1")).isFalse()
    }

    @Test fun `reboots are spread so the fleet does not blank together`() {
        // Real device ids are the server's random cuids, not sequential names.
        val offsets = (1..25).map { restart.staggerMs(java.util.UUID.nameUUIDFromBytes("unit-$it".toByteArray()).toString()) }
        assertThat(offsets.map { it / 60_000 }.distinct().size).isAtLeast(10)
        assertThat(offsets.all { it in 0 until TimeUnit.MINUTES.toMillis(20) }).isTrue()
        // Stable: the same minute every night.
        assertThat(restart.staggerMs("DEMO-7")).isEqualTo(restart.staggerMs("DEMO-7"))
    }
}
