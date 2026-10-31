package hu.receptor.player.core.common

import java.io.File
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

/**
 * An on-device log file that survives long enough to be useful.
 *
 * logcat's ring buffer holds minutes to hours. The questions this fleet actually generates
 * are of the form "why did the Alfa screen go blank last Tuesday?" — asked days later,
 * about a box nobody can physically reach, which has been up for six weeks. By then logcat
 * has discarded the incident entirely.
 *
 * Three files of 5 MB each: enough for roughly a week at this app's volume (six slot lines a
 * minute plus periodic sync), bounded so it can never threaten a 32 GB device.
 *
 * Writes are synchronous and the caller is expected to be off the playout deadline path —
 * the scheduler thread must never touch disk. [PlayerLog.d] calls from the engine are
 * therefore dropped to the file only, never blocking a slot boundary, because the engine
 * logs after the swap has already happened.
 */
class RotatingLog(
    private val directory: File,
    private val maxBytesPerFile: Long = DEFAULT_MAX_BYTES,
    private val fileCount: Int = DEFAULT_FILE_COUNT,
    private val clock: () -> Long = System::currentTimeMillis,
) {

    private val lock = Any()

    init {
        directory.mkdirs()
    }

    private fun file(index: Int) = File(directory, "player.$index.log")

    fun append(level: Char, tag: String, message: String, error: Throwable? = null) {
        val line = buildString {
            append(TIMESTAMP.format(Instant.ofEpochMilli(clock())))
            append(' ').append(level).append(' ').append(tag).append(": ").append(message)
            error?.let { append(" | ").append(it.stackTraceToString().lineSequence().take(6).joinToString(" / ")) }
            append('\n')
        }

        synchronized(lock) {
            runCatching {
                val current = file(0)
                if (current.length() + line.length > maxBytesPerFile) rotate()
                current.appendText(line)
            }
            // A failed log write must never propagate. Losing a line is a nuisance; taking
            // the screen down to report it is a site visit.
        }
    }

    private fun rotate() {
        // player.2 falls off the end; the rest shift down.
        file(fileCount - 1).delete()
        for (i in fileCount - 2 downTo 0) {
            val from = file(i)
            if (from.exists()) from.renameTo(file(i + 1))
        }
    }

    /**
     * The most recent lines, in **chronological order**, for the diagnostics screen and for
     * support requests.
     *
     * Ordering is the whole point and easy to get wrong: `player.0` is the newest file and
     * `player.2` the oldest, so reading them in index order produces a log that jumps
     * backwards in time at each rotation boundary — which is actively misleading when
     * someone is reconstructing an incident.
     *
     * Files are read newest-first only to stop early, then reversed so the result reads
     * forwards. That also avoids pulling all 15 MB into memory on a 4 GB box.
     */
    fun readRecent(maxLines: Int = 200): List<String> {
        val chunks = mutableListOf<List<String>>()
        synchronized(lock) {
            var collected = 0
            for (i in 0 until fileCount) {
                val f = file(i)
                if (!f.isFile) continue
                val lines = runCatching { f.readLines() }.getOrDefault(emptyList())
                chunks += lines
                collected += lines.size
                if (collected >= maxLines) break
            }
        }
        return chunks.asReversed().flatten().takeLast(maxLines)
    }

    /** The newest [maxBytes] of the log, oldest first, for an upload on request. */
    fun tail(maxBytes: Int): ByteArray {
        val chunks = mutableListOf<ByteArray>()
        synchronized(lock) {
            var remaining = maxBytes.toLong()
            for (i in 0 until fileCount) {
                if (remaining <= 0) break
                val f = file(i)
                if (!f.isFile) continue
                val take = minOf(remaining, f.length())
                val bytes = ByteArray(take.toInt())
                java.io.RandomAccessFile(f, "r").use {
                    it.seek(f.length() - take)
                    it.readFully(bytes)
                }
                chunks += bytes
                remaining -= take
            }
        }
        return chunks.asReversed().fold(ByteArray(0)) { all, part -> all + part }
    }

    fun totalBytes(): Long = (0 until fileCount).sumOf { file(it).length() }

    private companion object {
        const val DEFAULT_MAX_BYTES = 5L * 1024 * 1024
        const val DEFAULT_FILE_COUNT = 3
        val TIMESTAMP: DateTimeFormatter =
            DateTimeFormatter.ofPattern("MM-dd HH:mm:ss.SSS").withZone(ZoneOffset.UTC)
    }
}
