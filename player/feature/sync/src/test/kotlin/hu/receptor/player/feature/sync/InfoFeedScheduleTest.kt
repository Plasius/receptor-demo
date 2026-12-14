package hu.receptor.player.feature.sync

import com.google.common.truth.Truth.assertThat
import org.junit.Test
import java.time.ZoneId
import java.time.ZonedDateTime

class InfoFeedScheduleTest {

    private val schedule = InfoFeedSchedule()
    private fun at(hour: Int, minute: Int = 0) =
        ZonedDateTime.of(2026, 10, 6, hour, minute, 0, 0, ZoneId.of("Europe/Budapest")).toInstant().toEpochMilli()

    @Test fun `quiet from 01 00 up to, not including, 04 30`() {
        assertThat(schedule.isQuiet(at(0, 59))).isFalse()
        assertThat(schedule.isQuiet(at(1, 0))).isTrue()
        assertThat(schedule.isQuiet(at(4, 29))).isTrue()
        assertThat(schedule.isQuiet(at(4, 30))).isFalse()
    }

    @Test fun `the wait ends at 04 30`() {
        assertThat(schedule.msUntilQuietEnds(at(1, 0))).isEqualTo(210 * 60_000L)
        assertThat(schedule.msUntilQuietEnds(at(12, 0))).isEqualTo(0)
    }

    @Test fun `every 15 minutes, even when the server asks for 60 seconds`() {
        assertThat(schedule.delayAfter(fresh = true, serverRefreshSec = 60)).isEqualTo(15 * 60_000L)
    }

    @Test fun `the server may slow it down further, within reason`() {
        assertThat(schedule.delayAfter(fresh = true, serverRefreshSec = 30 * 60)).isEqualTo(30 * 60_000L)
        assertThat(schedule.delayAfter(fresh = true, serverRefreshSec = 24 * 3600)).isEqualTo(60 * 60_000L)
    }

    @Test fun `a failure retries after five minutes`() {
        assertThat(schedule.delayAfter(fresh = false, serverRefreshSec = null)).isEqualTo(5 * 60_000L)
    }

    @Test fun `a quiet window may wrap past midnight`() {
        val wrap = InfoFeedSchedule(quietFrom = java.time.LocalTime.of(23, 0), quietUntil = java.time.LocalTime.of(5, 0))
        assertThat(wrap.isQuiet(at(23, 30))).isTrue()
        assertThat(wrap.isQuiet(at(2, 0))).isTrue()
        assertThat(wrap.isQuiet(at(12, 0))).isFalse()
    }
}
