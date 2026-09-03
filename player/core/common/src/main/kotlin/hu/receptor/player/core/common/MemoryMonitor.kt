package hu.receptor.player.core.common

/**
 * Watches for the slow leak that only shows up after weeks of uptime.
 *
 * This fleet runs 24/7 and is never manually restarted, so a leak of a few megabytes an hour
 * — invisible in any test session — becomes an out-of-memory kill somewhere around week
 * three, on a box nobody can reach. The classic source on Android signage is the media
 * pipeline: released codecs that linger, or bitmaps that outlive their slot.
 *
 * Java heap alone would miss most of it. Hardware bitmaps and MediaCodec buffers live in the
 * **native** heap, which is exactly where this app's pressure is, so both are sampled.
 *
 * The signal is monotonic growth across a long window rather than absolute size. A box using
 * 900 MB steadily is fine; one climbing 5 MB an hour for a day is not, even at 300 MB.
 */
class MemoryMonitor(
    private val windowSize: Int = DEFAULT_WINDOW,
    private val growthThresholdBytes: Long = DEFAULT_GROWTH_THRESHOLD,
) {

    data class Sample(val atMs: Long, val javaHeapBytes: Long, val nativeHeapBytes: Long) {
        val totalBytes: Long get() = javaHeapBytes + nativeHeapBytes
    }

    private val samples = ArrayDeque<Sample>(windowSize)

    @Synchronized
    fun record(sample: Sample) {
        if (samples.size == windowSize) samples.removeFirst()
        samples.addLast(sample)
    }

    @Synchronized
    fun sampleCount(): Int = samples.size

    @Synchronized
    fun latest(): Sample? = samples.lastOrNull()

    /**
     * A description of the leak if one is apparent, or null.
     *
     * Compares the **median** of the older half against the median of the newer half, not
     * their averages. Averages are moved by a single sample, so a momentary spike — a loop
     * swap re-preparing the player, an unusually large creative — would raise a leak alarm
     * on a perfectly healthy box. A median needs the majority of the window to have shifted,
     * which is what "leak" actually means.
     */
    @Synchronized
    fun suspectedLeak(): String? {
        if (samples.size < windowSize) return null

        val ordered = samples.toList()
        val firstHalf = ordered.take(ordered.size / 2)
        val secondHalf = ordered.drop(ordered.size / 2)

        val growth = median(secondHalf) - median(firstHalf)
        if (growth < growthThresholdBytes) return null

        val elapsedMs = ordered.last().atMs - ordered.first().atMs
        val perHour = if (elapsedMs > 0) growth * 3_600_000 / elapsedMs else 0
        return "memory grew ${growth / 1_000_000}MB over ${elapsedMs / 60_000}min " +
            "(~${perHour / 1_000_000}MB/hour); native=" +
            "${ordered.last().nativeHeapBytes / 1_000_000}MB java=" +
            "${ordered.last().javaHeapBytes / 1_000_000}MB"
    }

    private fun median(window: List<Sample>): Long {
        val sorted = window.map { it.totalBytes }.sorted()
        val mid = sorted.size / 2
        return if (sorted.size % 2 == 1) sorted[mid] else (sorted[mid - 1] + sorted[mid]) / 2
    }

    private companion object {
        /** At one sample per five minutes, this is a four-hour window. */
        const val DEFAULT_WINDOW = 48
        const val DEFAULT_GROWTH_THRESHOLD = 50L * 1_000_000
    }
}
