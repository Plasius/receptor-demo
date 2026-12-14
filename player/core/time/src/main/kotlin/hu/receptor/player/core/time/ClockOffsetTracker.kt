package hu.receptor.player.core.time

/**
 * Tracks the server's view of this device's clock error, from the heartbeat response.
 *
 * The server stores `clockOffsetSec` and warns above 60 s, but **never applies it** to
 * incoming timestamps: `checkHourStart` compares the submitted `hourStart` directly
 * against server time. The spec document's "interpreted in server-corrected time" is a doc
 * bug, confirmed by the backend owner. So a drifting device that sends raw local time gets
 * its evidence rejected as `future_hour`, and the client must pre-correct.
 *
 * See docs/spec-notes.md §10.
 *
 * The **median** of recent samples is used rather than the latest or the mean, because a
 * single bad sample — one slow response, one GC pause on the server — must not be able to
 * shift an hour boundary and misfile an hour of billing evidence.
 *
 * With `auto_time` forced at provisioning this should sit at zero and the correction is a
 * no-op safety net. It exists for the case where NTP is unreachable on a restricted site
 * network, which is exactly when nobody is watching.
 */
class ClockOffsetTracker(private val capacity: Int = DEFAULT_CAPACITY) {

    private val samples = ArrayDeque<Double>(capacity)

    @Synchronized
    fun record(offsetSec: Double) {
        if (samples.size == capacity) samples.removeFirst()
        samples.addLast(offsetSec)
    }

    /** Median offset in milliseconds; 0 until the first heartbeat lands. */
    @Synchronized
    fun offsetMs(): Long {
        if (samples.isEmpty()) return 0L
        val sorted = samples.sorted()
        val mid = sorted.size / 2
        val median =
            if (sorted.size % 2 == 1) sorted[mid]
            else (sorted[mid - 1] + sorted[mid]) / 2.0
        return (median * 1000.0).toLong()
    }

    @Synchronized
    fun sampleCount(): Int = samples.size

    /** Mirrors the server's own threshold, so device and server agree on what "drifting" means. */
    fun isDrifting(): Boolean = kotlin.math.abs(offsetMs()) > DRIFT_WARNING_MS

    companion object {
        const val DEFAULT_CAPACITY = 9
        const val DRIFT_WARNING_MS = 60_000L
    }
}

/**
 * Wall-clock time with the server's offset applied. This is what stamps `hourStart`.
 *
 * Note the sign. The server computes `clockOffsetSec = serverTime - sentAt`, so a positive
 * offset means the device is *behind* and must be advanced to match the server.
 */
class CorrectedClock(
    private val wall: WallClock,
    private val tracker: ClockOffsetTracker,
) : WallClock {
    override fun nowMs(): Long = wall.nowMs() + tracker.offsetMs()

    /** The uncorrected device clock, for the heartbeat's `sentAt`. */
    fun rawNowMs(): Long = wall.nowMs()
}
