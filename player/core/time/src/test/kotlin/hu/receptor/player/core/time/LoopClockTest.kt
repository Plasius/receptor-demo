package hu.receptor.player.core.time

import com.google.common.truth.Truth.assertThat
import org.junit.Test
import kotlin.random.Random

class LoopClockTest {

    private var elapsed = 0L
    private val clock = LoopClock(MonotonicClock { elapsed })

    /** The fleet's standard loop: six ten-second slots. */
    private fun anchorStandardLoop() {
        clock.anchor(
            startOffsetsSec = intArrayOf(0, 10, 20, 30, 40, 50),
            durationsSec = intArrayOf(10, 10, 10, 10, 10, 10),
            loopDurationSec = 60,
            atElapsedMs = 0,
        )
    }

    @Test fun `boundaries follow the loop geometry exactly`() {
        anchorStandardLoop()
        assertThat((0L..6L).map { clock.boundaryElapsedMs(it) })
            .containsExactly(0L, 10_000L, 20_000L, 30_000L, 40_000L, 50_000L, 60_000L).inOrder()
    }

    @Test fun `uneven slot durations are honoured, not assumed uniform`() {
        // startOffsetSec is authoritative. Deriving offsets as index * slotDuration would
        // silently mistime every slot after the first uneven one.
        clock.anchor(
            startOffsetsSec = intArrayOf(0, 15, 20),
            durationsSec = intArrayOf(15, 5, 10),
            loopDurationSec = 30,
            atElapsedMs = 0,
        )
        assertThat((0L..3L).map { clock.boundaryElapsedMs(it) })
            .containsExactly(0L, 15_000L, 20_000L, 30_000L).inOrder()
        assertThat(clock.durationMsOf(1)).isEqualTo(5_000L)
    }

    @Test fun `drift is structurally zero over a simulated day`() {
        // 8640 slots is 24 hours of a six-slot minute loop. The assertion is exact
        // equality, not a tolerance: with deadlines computed from the origin there is no
        // accumulation to tolerate.
        anchorStandardLoop()
        val slotsPerDay = 6L * 60 * 24

        for (n in 0..slotsPerDay) {
            val expected = (n / 6) * 60_000L + (n % 6) * 10_000L
            assertThat(clock.boundaryElapsedMs(n)).isEqualTo(expected)
        }
        // After a full day the loop has advanced by exactly 24 hours.
        assertThat(clock.boundaryElapsedMs(slotsPerDay)).isEqualTo(24L * 60 * 60 * 1000)
    }

    @Test fun `randomised jitter and freezes cannot move a boundary`() {
        // The property that matters: no observation of the clock, however irregular, can
        // change where the boundaries are. Deadlines depend only on the origin.
        anchorStandardLoop()
        val random = Random(20260903)
        val expected = (0L..2000L).map { clock.boundaryElapsedMs(it) }

        repeat(2000) {
            // Simulate wildly irregular scheduling, including long freezes.
            elapsed += random.nextLong(0, 5_000)
            if (random.nextInt(50) == 0) elapsed += random.nextLong(0, 120_000)
            clock.positionAt()
        }

        assertThat((0L..2000L).map { clock.boundaryElapsedMs(it) }).isEqualTo(expected)
    }

    @Test fun `position reports the slot actually due`() {
        anchorStandardLoop()

        assertThat(clock.positionAt(0).slotIndex).isEqualTo(0)
        assertThat(clock.positionAt(9_999).slotIndex).isEqualTo(0)
        assertThat(clock.positionAt(10_000).slotIndex).isEqualTo(1)
        assertThat(clock.positionAt(55_000).slotIndex).isEqualTo(5)

        val secondCycle = clock.positionAt(65_000)
        assertThat(secondCycle.cycle).isEqualTo(1)
        assertThat(secondCycle.slotIndex).isEqualTo(0)
        assertThat(secondCycle.absoluteSlot).isEqualTo(6)
        assertThat(secondCycle.intoSlotMs).isEqualTo(5_000)
    }

    @Test fun `a long freeze resolves to the slot due now, not the one missed`() {
        // After a stall the correct behaviour is to jump to the present. Replaying missed
        // slots would fabricate plays that never appeared on screen, and this evidence is
        // what a delivery guarantee is settled on.
        anchorStandardLoop()
        val afterStall = clock.positionAt(elapsedMs = 3_725_000)   // just over an hour in

        assertThat(afterStall.cycle).isEqualTo(62)
        assertThat(afterStall.slotIndex).isEqualTo(0)
        assertThat(afterStall.intoSlotMs).isEqualTo(5_000)
    }

    @Test fun `lateness is measured against the boundary, not the previous tick`() {
        anchorStandardLoop()
        assertThat(clock.latenessMs(absoluteSlot = 3, atElapsedMs = 30_012)).isEqualTo(12)
        assertThat(clock.latenessMs(absoluteSlot = 3, atElapsedMs = 29_990)).isEqualTo(-10)
    }

    @Test fun `only the final slot of a cycle is a safe swap point`() {
        // A loop swap mid-cycle would leave a partially played loop, and the play log would
        // attribute slots to a booking that never finished its turn.
        anchorStandardLoop()
        assertThat((0L..5L).map { clock.isLastSlotOfCycle(it) })
            .containsExactly(false, false, false, false, false, true).inOrder()
        assertThat(clock.isLastSlotOfCycle(11)).isTrue()
    }

    @Test fun `re-anchoring keeps phase continuous`() {
        // A swap re-anchors at the boundary where it happened, so the new loop starts
        // exactly where the old one ended rather than jumping.
        anchorStandardLoop()
        val swapAt = clock.boundaryElapsedMs(6)     // start of the second cycle

        clock.anchor(intArrayOf(0, 10, 20), intArrayOf(10, 10, 10), 30, atElapsedMs = swapAt)

        assertThat(clock.boundaryElapsedMs(0)).isEqualTo(swapAt)
        assertThat(clock.boundaryElapsedMs(1)).isEqualTo(swapAt + 10_000)
        assertThat(clock.positionAt(swapAt).slotIndex).isEqualTo(0)
    }

    @Test fun `a single-slot loop is valid`() {
        clock.anchor(intArrayOf(0), intArrayOf(10), 10, atElapsedMs = 0)
        assertThat(clock.boundaryElapsedMs(3)).isEqualTo(30_000)
        assertThat(clock.isLastSlotOfCycle(3)).isTrue()
    }

    @Test fun `wall-clock anchoring puts every device on the same slot at the same moment`() {
        // A network is sold as one inventory unit. Anchoring on whenever each device
        // happened to start would leave one screen on slot 3 while its neighbour showed
        // slot 5 — the same advert sold as synchronised, delivered as a scatter.
        val loopSec = 60
        val offsets = intArrayOf(0, 10, 20, 30, 40, 50)
        val durations = intArrayOf(10, 10, 10, 10, 10, 10)

        // Two devices with completely unrelated uptimes, anchoring at the same instant.
        val wallNow = 1_788_256_837_000L      // 37 seconds into some loop

        val deviceA = LoopClock(MonotonicClock { 5_000 })
        deviceA.anchor(offsets, durations, loopSec, atElapsedMs = 5_000, wallClockMs = wallNow)

        val deviceB = LoopClock(MonotonicClock { 9_999_000 })
        deviceB.anchor(offsets, durations, loopSec, atElapsedMs = 9_999_000, wallClockMs = wallNow)

        // Both are 37 seconds into the loop, so both are on slot 3.
        assertThat(deviceA.positionAt(5_000).slotIndex).isEqualTo(3)
        assertThat(deviceB.positionAt(9_999_000).slotIndex).isEqualTo(3)
        assertThat(deviceA.positionAt(5_000).intoSlotMs)
            .isEqualTo(deviceB.positionAt(9_999_000).intoSlotMs)
    }

    @Test fun `wall-clock anchoring still leaves timing on the monotonic clock`() {
        // Phase is taken once from the wall clock; the boundaries themselves must not move
        // afterwards, or an NTP correction mid-loop would stretch or skip a slot.
        clock.anchor(
            intArrayOf(0, 10, 20), intArrayOf(10, 10, 10), 30,
            atElapsedMs = 1_000, wallClockMs = 1_788_256_820_000L,
        )
        val boundaries = (0L..4L).map { clock.boundaryElapsedMs(it) }

        // Boundaries are exactly one slot apart regardless of what the wall clock does next.
        val gaps = boundaries.zipWithNext { a, b -> b - a }
        assertThat(gaps.distinct()).containsExactly(10_000L)
    }

    @Test fun `without a wall clock it anchors where it is told, as before`() {
        clock.anchor(intArrayOf(0, 10), intArrayOf(10, 10), 20, atElapsedMs = 7_777)
        assertThat(clock.boundaryElapsedMs(0)).isEqualTo(7_777)
    }

    @Test fun `an empty loop is rejected rather than played as nothing`() {
        val thrown = runCatching {
            clock.anchor(IntArray(0), IntArray(0), 0, atElapsedMs = 0)
        }.exceptionOrNull()
        assertThat(thrown).isInstanceOf(IllegalArgumentException::class.java)
    }
}
