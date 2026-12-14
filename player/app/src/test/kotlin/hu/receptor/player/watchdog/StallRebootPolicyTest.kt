package hu.receptor.player.watchdog

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class StallRebootPolicyTest {

    private val min = 60_000L
    private val hour = 60 * min
    private val start = 1_000_000_000_000L

    @Test fun `the first stall reboots at once`() {
        assertThat(StallRebootPolicy.allows(start, lastRebootAtMs = null, streak = 0)).isTrue()
        assertThat(StallRebootPolicy.nextStreak(start, lastRebootAtMs = null, streak = 0)).isEqualTo(1)
    }

    @Test fun `a reboot that did not help is retried after thirty minutes`() {
        assertThat(StallRebootPolicy.allows(start + 29 * min, start, streak = 1)).isFalse()
        assertThat(StallRebootPolicy.allows(start + 30 * min, start, streak = 1)).isTrue()
    }

    @Test fun `a stall that never clears falls back to one reboot per three hours`() {
        // A minute-by-minute stall, as the engine reports it.
        var last: Long? = null
        var streak = 0
        val reboots = mutableListOf<Long>()
        for (minute in 0L..(10 * 60)) {
            val now = start + minute * min
            if (StallRebootPolicy.allows(now, last, streak)) {
                streak = StallRebootPolicy.nextStreak(now, last, streak)
                last = now
                reboots += minute
            }
        }
        assertThat(reboots).containsExactly(0L, 30L, 60L, 90L, 270L, 450L).inOrder()
    }

    @Test fun `a quiet six hours starts the count again`() {
        assertThat(StallRebootPolicy.nextStreak(start + 6 * hour, start, streak = 9)).isEqualTo(1)
        assertThat(StallRebootPolicy.nextStreak(start + 5 * hour, start, streak = 9)).isEqualTo(10)
    }

    @Test fun `a clock that moved backwards does not block recovery`() {
        assertThat(StallRebootPolicy.allows(start - hour, start, streak = 9)).isTrue()
    }
}
