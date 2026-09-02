package hu.receptor.player.core.time

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ClockOffsetTrackerTest {

    @Test
    fun `reports no correction before the first heartbeat`() {
        assertThat(ClockOffsetTracker().offsetMs()).isEqualTo(0L)
    }

    @Test
    fun `a single outlier cannot shift the correction`() {
        // The reason for a median rather than a mean or the latest value: one slow
        // response must not be able to move an hour boundary and misfile an hour of
        // billing evidence.
        val tracker = ClockOffsetTracker()
        repeat(8) { tracker.record(2.0) }
        tracker.record(3600.0)

        assertThat(tracker.offsetMs()).isEqualTo(2000L)
        assertThat(tracker.isDrifting()).isFalse()
    }

    @Test
    fun `sustained drift is reported once it dominates the window`() {
        val tracker = ClockOffsetTracker()
        repeat(9) { tracker.record(120.0) }
        assertThat(tracker.offsetMs()).isEqualTo(120_000L)
        assertThat(tracker.isDrifting()).isTrue()
    }

    @Test
    fun `the window is bounded so old samples stop counting`() {
        val tracker = ClockOffsetTracker(capacity = 3)
        tracker.record(100.0); tracker.record(100.0); tracker.record(100.0)
        assertThat(tracker.offsetMs()).isEqualTo(100_000L)

        tracker.record(0.0); tracker.record(0.0); tracker.record(0.0)
        assertThat(tracker.sampleCount()).isEqualTo(3)
        assertThat(tracker.offsetMs()).isEqualTo(0L)
    }

    @Test
    fun `a positive offset advances the device clock`() {
        // Server computes serverTime - sentAt, so positive means the device is BEHIND.
        val tracker = ClockOffsetTracker().apply { repeat(5) { record(30.0) } }
        val corrected = CorrectedClock(WallClock { 1_000_000L }, tracker)

        assertThat(corrected.nowMs()).isEqualTo(1_030_000L)
        assertThat(corrected.rawNowMs()).isEqualTo(1_000_000L)
    }

    @Test
    fun `correction can move a timestamp into the previous hour`() {
        // The case that makes pre-correction worth doing: a device 90 seconds fast, just
        // after the hour. Uncorrected it files the play under the wrong hour.
        val justAfterHour = HourBoundaries.parseUtc("2026-09-01T10:00:30.000Z")
        val tracker = ClockOffsetTracker().apply { repeat(5) { record(-90.0) } }
        val corrected = CorrectedClock(WallClock { justAfterHour }, tracker)

        assertThat(HourBoundaries.formatUtc(HourBoundaries.hourStartMs(corrected.nowMs())))
            .isEqualTo("2026-09-01T09:00:00.000Z")
    }
}
