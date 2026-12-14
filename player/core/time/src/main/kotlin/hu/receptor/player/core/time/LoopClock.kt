package hu.receptor.player.core.time

/**
 * The playout timebase: which slot should be on screen, and when the next boundary falls.
 *
 * **Every deadline is computed from the loop origin, never from the previous deadline.**
 * That is the whole design. `previous + duration` accumulates the error of every decode
 * hiccup and scheduler wobble, and over a 24/7 loop those add up until play counts stop
 * matching elapsed time — which is exactly the evidence a 97% delivery guarantee is settled
 * on. Computing `origin + n·loop + offset` makes drift structurally impossible rather than
 * empirically small.
 *
 * The base clock is monotonic ([MonotonicClock], `elapsedRealtime` in production): it
 * survives deep sleep and cannot be stepped by NTP mid-loop. Wall time is used only to
 * decide which *hour* a play belongs to, never when a slot ends.
 */
class LoopClock(private val mono: MonotonicClock) {

    /** Where playout is on the timeline. [absoluteSlot] counts slots since the origin. */
    data class Position(
        val absoluteSlot: Long,
        val cycle: Long,
        val slotIndex: Int,
        val intoSlotMs: Long,
    )

    private var originElapsedMs: Long = 0
    private var loopDurationMs: Long = 0
    private var offsetsMs: LongArray = LongArray(0)
    private var durationsMs: LongArray = LongArray(0)

    val slotCount: Int get() = offsetsMs.size
    val isAnchored: Boolean get() = slotCount > 0

    /**
     * Fixes the loop origin.
     *
     * Called on exactly three occasions: the first start, a loop swap (anchored at the
     * boundary where the swap happened, so phase stays continuous), and recovery from a gap
     * longer than one loop. Anchoring at any other time would silently shift the phase.
     *
     * **Phase comes from the wall clock when [wallClockMs] is supplied.** A network is sold
     * as one inventory unit, so every screen on it must be showing the same slot at the same
     * moment. Anchoring on whenever each device happened to start playing would leave one
     * unit on slot 3 while its neighbour showed slot 5 — the same advert paid for as a
     * synchronised network, delivered as a scatter.
     *
     * Only the *phase* comes from the wall clock, taken once. Timing still runs on the
     * monotonic clock, so an NTP correction mid-loop cannot stretch or skip a slot.
     */
    fun anchor(
        startOffsetsSec: IntArray,
        durationsSec: IntArray,
        loopDurationSec: Int,
        atElapsedMs: Long = mono.elapsedMs(),
        wallClockMs: Long? = null,
    ) {
        require(startOffsetsSec.size == durationsSec.size) { "offsets and durations differ" }
        require(startOffsetsSec.isNotEmpty()) { "a loop needs at least one slot" }
        val loopMs = loopDurationSec * 1000L
        originElapsedMs = if (wallClockMs != null && loopMs > 0) {
            // Rewind the origin to where this loop *would* have begun, so boundaries land on
            // wall-clock loop boundaries shared by every device on the network.
            atElapsedMs - Math.floorMod(wallClockMs, loopMs)
        } else {
            atElapsedMs
        }
        offsetsMs = LongArray(startOffsetsSec.size) { startOffsetsSec[it] * 1000L }
        durationsMs = LongArray(durationsSec.size) { durationsSec[it] * 1000L }
        loopDurationMs = loopDurationSec * 1000L
    }

    /** When slot [absoluteSlot] begins, on the monotonic timeline. */
    fun boundaryElapsedMs(absoluteSlot: Long): Long {
        val cycle = Math.floorDiv(absoluteSlot, slotCount.toLong())
        val index = Math.floorMod(absoluteSlot, slotCount.toLong()).toInt()
        return originElapsedMs + cycle * loopDurationMs + offsetsMs[index]
    }

    fun slotIndexOf(absoluteSlot: Long): Int =
        Math.floorMod(absoluteSlot, slotCount.toLong()).toInt()

    fun durationMsOf(absoluteSlot: Long): Long = durationsMs[slotIndexOf(absoluteSlot)]

    /** True when [absoluteSlot] is the last slot of its cycle — the only place a swap is safe. */
    fun isLastSlotOfCycle(absoluteSlot: Long): Boolean =
        slotIndexOf(absoluteSlot) == slotCount - 1

    /** Where the timeline says we are at [elapsedMs]. */
    fun positionAt(elapsedMs: Long = mono.elapsedMs()): Position {
        val sinceOrigin = elapsedMs - originElapsedMs
        val cycle = Math.floorDiv(sinceOrigin, loopDurationMs)
        val intoCycle = Math.floorMod(sinceOrigin, loopDurationMs)

        // Linear scan over at most a handful of slots; a binary search would be false
        // precision at this size and harder to read.
        var index = 0
        for (i in offsetsMs.indices) {
            if (intoCycle >= offsetsMs[i]) index = i else break
        }
        val absolute = cycle * slotCount + index
        return Position(absolute, cycle, index, intoCycle - offsetsMs[index])
    }

    /**
     * How late we are for [absoluteSlot]'s boundary. Negative means early.
     *
     * Recorded on every tick: p99 lateness is a first-class health metric, because a
     * scheduler that is quietly slipping is the earliest visible sign that the box is
     * struggling.
     */
    fun latenessMs(absoluteSlot: Long, atElapsedMs: Long = mono.elapsedMs()): Long =
        atElapsedMs - boundaryElapsedMs(absoluteSlot)
}
