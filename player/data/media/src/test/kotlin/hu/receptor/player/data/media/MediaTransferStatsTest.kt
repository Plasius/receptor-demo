package hu.receptor.player.data.media

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class MediaTransferStatsTest {

    private class MemoryStore : MediaTransferStats.Store {
        var snapshot: MediaTransferStats.Snapshot? = null
        override fun load() = snapshot
        override fun save(snapshot: MediaTransferStats.Snapshot) { this.snapshot = snapshot }
    }

    @Test fun `the monthly total survives a restart`() {
        // The whole reason this counter exists: a bandwidth blowout is invisible from the
        // server, so the device must be able to answer "how much have I pulled this month?"
        // A per-process counter reads zero after every restart and answers nothing.
        val store = MemoryStore()
        MediaTransferStats(store) { "2026-09" }.apply {
            recordRequest(); recordBytes(31_000_000)
        }

        val afterRestart = MediaTransferStats(store) { "2026-09" }

        assertThat(afterRestart.bytesDownloaded).isEqualTo(31_000_000)
        assertThat(afterRestart.requestsIssued).isEqualTo(1)
    }

    @Test fun `counters roll over on the calendar month`() {
        // The budget is stated per month, so the figure has to match that period.
        val store = MemoryStore()
        MediaTransferStats(store) { "2026-09" }.apply { recordBytes(400_000_000) }

        val october = MediaTransferStats(store) { "2026-10" }

        assertThat(october.bytesDownloaded).isEqualTo(0)
        assertThat(october.month).isEqualTo("2026-10")
    }

    @Test fun `a rollover mid-run resets the running total`() {
        var month = "2026-09"
        val stats = MediaTransferStats(MemoryStore()) { month }
        stats.recordBytes(100)
        assertThat(stats.bytesDownloaded).isEqualTo(100)

        month = "2026-10"
        stats.recordBytes(50)

        assertThat(stats.bytesDownloaded).isEqualTo(50)
    }

    @Test fun `cache hits survive a restart too`() {
        // They originally did not, and the diagnostics panel then reported zero cache hits
        // on a device whose cache was working perfectly — a number wrong only in the
        // alarming direction.
        val store = MemoryStore()
        MediaTransferStats(store) { "2026-09" }.apply {
            recordCacheHit(); recordCacheHit(); recordCacheHit()
        }

        assertThat(MediaTransferStats(store) { "2026-09" }.cacheHits).isEqualTo(3)
    }

    @Test fun `it works without any persistence`() {
        val stats = MediaTransferStats()
        stats.recordBytes(10); stats.recordRequest(); stats.recordCacheHit()

        assertThat(stats.bytesDownloaded).isEqualTo(10)
        assertThat(stats.cacheHits).isEqualTo(1)
    }

    @Test fun `the month key is UTC and zero padded`() {
        val jan = java.time.Instant.parse("2026-01-05T00:00:00Z").toEpochMilli()
        assertThat(MediaTransferStats.defaultMonthKey(jan)).isEqualTo("2026-01")
    }
}
