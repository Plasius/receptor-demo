package hu.receptor.player.provisioning

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class OutageTrackerTest {

    private val min = 60_000L
    private val start = 1_000_000_000_000L
    private var stored: String? = null
    private val tracker = OutageTracker(load = { stored }, save = { stored = it })
    private val offline = OutageSample(
        wifiEnabled = false, hasNetwork = false, wifiState = "DISCONNECTED",
        rssi = null, savedNetworks = 0, temperatureC = 60,
    )

    @Test fun `a healthy unit records nothing`() {
        assertThat(tracker.onTick(start, start - min, start - 60 * min) { offline }).isNull()
        assertThat(stored).isNull()
    }

    @Test fun `a fresh start is not an outage`() {
        assertThat(tracker.onTick(start + min, null, start) { offline }).isNull()
        assertThat(stored).isNull()
    }

    @Test fun `an outage is reported once, when it ends, with what was seen`() {
        val lastHeard = start
        tracker.onTick(start + 5 * min, lastHeard, start - 60 * min) { offline }
        tracker.onTick(
            start + 6 * min, lastHeard, start - 60 * min,
        ) { offline.copy(wifiEnabled = true, wifiState = "SCANNING", rssi = -82, temperatureC = 71) }

        val report = tracker.onTick(start + 7 * min, start + 7 * min - 1, start - 60 * min) { offline }

        assertThat(report).isEqualTo("min=7 samples=2 wifiOff=1 noNet=2 state=SCANNING rssi=-82..-82 saved=0 tempMax=71")
        assertThat(report!!.length).isAtMost(200)
        assertThat(stored).isNull()
        assertThat(tracker.onTick(start + 8 * min, start + 8 * min, start) { offline }).isNull()
    }

    @Test fun `it carries on across a reboot, keeping the original start`() {
        tracker.onTick(start + 10 * min, start, start - 60 * min) { offline }
        val rebootedAt = start + 180 * min

        // Straight after the reboot: no heartbeat yet, and well inside the start-up grace.
        tracker.onTick(rebootedAt + min, null, rebootedAt) { offline }

        assertThat(OutageSummary.decode(stored!!)?.startedAtMs).isEqualTo(start)
        assertThat(OutageSummary.decode(stored!!)?.samples).isEqualTo(2)
    }

    @Test fun `a summary survives being stored, with or without readings`() {
        val empty = OutageSummary(startedAtMs = start)
        val full = empty.plus(offline.copy(rssi = -70))
        assertThat(OutageSummary.decode(empty.encode())).isEqualTo(empty)
        assertThat(OutageSummary.decode(full.encode())).isEqualTo(full)
        assertThat(OutageSummary.decode("rubbish")).isNull()
    }
}
