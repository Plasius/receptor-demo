package hu.receptor.player.feature.playout

import com.google.common.truth.Truth.assertThat
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.testing.FakeClock
import org.junit.Test

/**
 * The failure being guarded against is the quiet one: a frozen screen while the app reports
 * itself healthy. A crash is loud and the launcher handles it; this is the case that would
 * otherwise sit undetected until someone walked past the screen.
 */
class PlayoutWatchdogTest {

    private val clock = FakeClock()
    private var rerenders = 0
    private var rebuilds = 0
    private var gaveUp = 0

    private fun watchdog() = PlayoutWatchdog(
        mono = clock, log = PlayerLog.NoOp,
        onRerender = { rerenders++ },
        onRebuildPlayer = { rebuilds++ },
        onGiveUp = { gaveUp++ },
    )

    @Test fun `healthy playout is left alone`() {
        val dog = watchdog()
        repeat(20) {
            clock.advance(10_000)
            dog.onTick(10_000)
            dog.onFrameRendered()
            assertThat(dog.check()).isFalse()
        }
        assertThat(rerenders + rebuilds + gaveUp).isEqualTo(0)
    }

    @Test fun `it does nothing until playout has actually started`() {
        // An unprovisioned box, or one waiting for its first download, is not stalled.
        val dog = watchdog()
        clock.advance(10 * 60_000)
        assertThat(dog.check()).isFalse()
    }

    @Test fun `a stalled scheduler is caught`() {
        val dog = watchdog()
        dog.onTick(10_000)
        dog.onFrameRendered()

        clock.advance(16_000)

        assertThat(dog.check()).isTrue()
        assertThat(rerenders).isEqualTo(1)
    }

    @Test fun `a ticking scheduler in front of a wedged decoder is still caught`() {
        // The subtle case: the timeline advances, so everything looks fine, but no frames
        // reach the screen. Watching only the scheduler would miss it entirely.
        val dog = watchdog()
        dog.onTick(10_000)
        dog.onFrameRendered()

        repeat(3) {
            clock.advance(10_000)
            dog.onTick(10_000)   // scheduler healthy
            // ...but no onFrameRendered()
        }

        assertThat(dog.check()).isTrue()
    }

    @Test fun `a still image does not look like a stalled decoder`() {
        // An image slot produces one frame and then nothing, which must not be mistaken for
        // a wedged decoder — otherwise every image slot would trigger recovery.
        val dog = watchdog()
        repeat(10) {
            clock.advance(10_000)
            dog.onTick(10_000)
            dog.onStaticContent()
            assertThat(dog.check()).isFalse()
        }
    }

    @Test fun `escalation is graded, cheapest remedy first`() {
        // Each step costs more visible black, so the order matters.
        val dog = watchdog()
        dog.onTick(10_000)
        dog.onFrameRendered()

        clock.advance(16_000); dog.check()
        assertThat(rerenders to rebuilds to gaveUp).isEqualTo(1 to 0 to 0)

        clock.advance(16_000); dog.check()
        assertThat(rerenders to rebuilds to gaveUp).isEqualTo(1 to 1 to 0)

        clock.advance(16_000); dog.check()
        assertThat(gaveUp).isEqualTo(1)
    }

    @Test fun `recovery resets the escalation ladder`() {
        val dog = watchdog()
        dog.onTick(10_000); dog.onFrameRendered()
        clock.advance(16_000)
        dog.check()
        assertThat(rerenders).isEqualTo(1)

        // Playout comes back.
        clock.advance(1_000); dog.onTick(10_000); dog.onFrameRendered()
        clock.advance(16_000)
        dog.check()

        // A later, unrelated stall starts again at the cheapest remedy rather than
        // jumping straight to killing the process.
        assertThat(rerenders).isEqualTo(2)
        assertThat(gaveUp).isEqualTo(0)
    }

    @Test fun `a slow slot is not mistaken for a stall`() {
        // False positives cost visible black, so the tolerance is deliberately generous.
        val dog = watchdog()
        dog.onTick(10_000); dog.onFrameRendered()

        clock.advance(14_000)

        assertThat(dog.check()).isFalse()
    }

    @Test fun `standing down stops intervention`() {
        val dog = watchdog()
        dog.onTick(10_000); dog.onFrameRendered()
        dog.standDown()

        clock.advance(60_000)

        assertThat(dog.check()).isFalse()
    }
}
