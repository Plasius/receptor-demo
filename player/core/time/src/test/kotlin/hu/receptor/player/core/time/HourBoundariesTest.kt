package hu.receptor.player.core.time

import com.google.common.truth.Truth.assertThat
import org.junit.Test
import java.time.Instant

class HourBoundariesTest {

    private fun ms(iso: String) = Instant.parse(iso).toEpochMilli()

    @Test
    fun `floors to the containing UTC hour`() {
        assertThat(HourBoundaries.hourStartMs(ms("2026-09-01T09:47:13.842Z")))
            .isEqualTo(ms("2026-09-01T09:00:00Z"))
    }

    @Test
    fun `an exact hour is its own bucket`() {
        val exact = ms("2026-09-01T09:00:00Z")
        assertThat(HourBoundaries.hourStartMs(exact)).isEqualTo(exact)
    }

    @Test
    fun `bucketing is unaffected by Budapest DST`() {
        // Buckets are UTC, so the local offset never enters into it. Hungary switches on
        // 2026-03-29; a slot either side must still land in a clean UTC hour.
        val beforeSwitch = ms("2026-03-29T00:30:00Z")
        val afterSwitch = ms("2026-03-29T01:30:00Z")
        assertThat(HourBoundaries.hourStartMs(beforeSwitch)).isEqualTo(ms("2026-03-29T00:00:00Z"))
        assertThat(HourBoundaries.hourStartMs(afterSwitch)).isEqualTo(ms("2026-03-29T01:00:00Z"))
    }

    @Test
    fun `formats with a literal Z and explicit milliseconds`() {
        // An offset form like +02:00 422s the ENTIRE batch, and Instant.toString() drops
        // the .000 when milliseconds are zero. Both are pinned here.
        assertThat(HourBoundaries.formatUtc(ms("2026-09-01T09:00:00Z")))
            .isEqualTo("2026-09-01T09:00:00.000Z")
        assertThat(HourBoundaries.formatUtc(ms("2026-09-01T09:00:00.842Z")))
            .isEqualTo("2026-09-01T09:00:00.842Z")
    }

    @Test
    fun `every formatted hour start is hour-aligned and matches the documented example`() {
        // docs/player-api.md §5 shows exactly this string.
        val hour = HourBoundaries.hourStartMs(ms("2026-09-01T09:59:59.999Z"))
        assertThat(HourBoundaries.isHourAligned(hour)).isTrue()
        assertThat(HourBoundaries.formatUtc(hour)).isEqualTo("2026-09-01T09:00:00.000Z")
    }

    @Test
    fun `format and parse round-trip`() {
        val hour = HourBoundaries.hourStartMs(ms("2026-12-31T23:17:00Z"))
        assertThat(HourBoundaries.parseUtc(HourBoundaries.formatUtc(hour))).isEqualTo(hour)
    }
}
