package hu.receptor.player.core.common

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class MemoryMonitorTest {

    private fun monitor() = MemoryMonitor(windowSize = 10, growthThresholdBytes = 50_000_000)

    private fun sample(i: Int, totalMb: Long) = MemoryMonitor.Sample(
        atMs = i * 5L * 60_000,
        javaHeapBytes = totalMb * 1_000_000 / 2,
        nativeHeapBytes = totalMb * 1_000_000 / 2,
    )

    @Test fun `no verdict before a full window`() {
        val m = monitor()
        repeat(9) { m.record(sample(it, 100 + it * 50L)) }
        assertThat(m.suspectedLeak()).isNull()
    }

    @Test fun `steady high usage is not a leak`() {
        // A box sitting at 900MB is fine. Absolute size is not the signal.
        val m = monitor()
        repeat(10) { m.record(sample(it, 900)) }
        assertThat(m.suspectedLeak()).isNull()
    }

    @Test fun `sustained growth is reported with a rate`() {
        val m = monitor()
        repeat(10) { m.record(sample(it, 200 + it * 20L)) }

        val verdict = m.suspectedLeak()
        assertThat(verdict).isNotNull()
        assertThat(verdict).contains("MB/hour")
    }

    @Test fun `a single spike does not trigger it`() {
        // A loop swap re-preparing the player, or an unusually large creative, briefly moves
        // the number. Comparing averages would raise an alarm on a healthy box; comparing
        // medians requires the majority of the window to have shifted.
        val m = monitor()
        repeat(9) { m.record(sample(it, 200)) }
        m.record(sample(9, 900))

        assertThat(m.suspectedLeak()).isNull()
    }

    @Test fun `noisy but non-growing usage does not trigger it`() {
        // Real memory readings bounce around. Only a sustained shift counts.
        val m = monitor()
        val noisy = listOf(200L, 260, 210, 250, 220, 240, 205, 255, 215, 245)
        noisy.forEachIndexed { i, mb -> m.record(sample(i, mb)) }

        assertThat(m.suspectedLeak()).isNull()
    }

    @Test fun `native heap growth alone is caught`() {
        // Where this app's pressure actually lives: hardware bitmaps and codec buffers are
        // native, so watching the Java heap alone would miss the leak entirely.
        val m = monitor()
        repeat(10) {
            m.record(
                MemoryMonitor.Sample(
                    atMs = it * 5L * 60_000,
                    javaHeapBytes = 100_000_000,
                    nativeHeapBytes = 100_000_000 + it * 20_000_000L,
                )
            )
        }
        assertThat(m.suspectedLeak()).contains("native=")
    }

    @Test fun `the window is bounded so old samples stop counting`() {
        val m = monitor()
        repeat(10) { m.record(sample(it, 200 + it * 20L)) }
        assertThat(m.suspectedLeak()).isNotNull()

        // Usage flattens out; the earlier climb ages out of the window.
        repeat(10) { m.record(sample(10 + it, 400)) }
        assertThat(m.sampleCount()).isEqualTo(10)
        assertThat(m.suspectedLeak()).isNull()
    }
}
