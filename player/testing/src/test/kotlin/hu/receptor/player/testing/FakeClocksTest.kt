package hu.receptor.player.testing

import com.google.common.truth.Truth.assertThat
import org.junit.Test
import java.time.Instant

class FakeClocksTest {

    @Test
    fun `the default wall clock is the timestamp used throughout the spec document`() {
        // Hand-computing epoch millis is exactly the kind of thing that goes wrong quietly;
        // this pins it.
        assertThat(Instant.ofEpochMilli(FakeClock.DEFAULT_WALL_MS).toString())
            .isEqualTo("2026-09-01T10:00:00Z")
    }

    @Test
    fun `an NTP step moves wall time without touching monotonic time`() {
        // The property that lets a test prove slot timing survives a clock correction
        // while hour attribution follows it.
        val clock = FakeClock()
        val elapsedBefore = clock.elapsedMs()

        clock.stepWallClock(-90_000)

        assertThat(clock.elapsedMs()).isEqualTo(elapsedBefore)
        assertThat(clock.nowMs()).isEqualTo(FakeClock.DEFAULT_WALL_MS - 90_000)
    }

    @Test
    fun `deadlines fire at their own deadline, not at the end of the jump`() {
        // A task that schedules the next one must observe the correct time, or every
        // drift test built on this scheduler would be measuring the scheduler's own bug.
        val clock = FakeClock()
        val scheduler = FakeScheduler(clock)
        val observed = mutableListOf<Long>()

        scheduler.postAtElapsed(1_000) { observed += clock.elapsedMs() }
        scheduler.postAtElapsed(2_500) { observed += clock.elapsedMs() }

        scheduler.advance(10_000)

        assertThat(observed).containsExactly(1_000L, 2_500L).inOrder()
        assertThat(clock.elapsedMs()).isEqualTo(10_000L)
    }

    @Test
    fun `a cancelled deadline does not fire`() {
        val clock = FakeClock()
        val scheduler = FakeScheduler(clock)
        var fired = false

        scheduler.postAtElapsed(1_000) { fired = true }.cancel()
        scheduler.advance(5_000)

        assertThat(fired).isFalse()
        assertThat(scheduler.pendingCount()).isEqualTo(0)
    }
}
