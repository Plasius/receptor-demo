package hu.receptor.player.provisioning

import com.google.common.truth.Truth.assertThat
import hu.receptor.player.provisioning.ConnectionWatchdogPolicy.Action
import org.junit.Test

class ConnectionWatchdogPolicyTest {

    private val min = 60_000L
    private val hour = 60 * min
    private val start = 1_000_000_000_000L
    private val longUp = 10 * hour

    /** Ticks once a minute with no network from the outage's start, as the service does. */
    private fun ConnectionWatchdogPolicy.offlineUntil(until: Long, lastReboot: Long? = null, uptime: Long = longUp): Action {
        var last = Action.NONE
        var t = start
        while (t <= until) { last = onTick(t, start, lastReboot, uptime, hasNetwork = false); t += min }
        return last
    }

    @Test fun `a reachable or unregistered unit is left alone`() {
        val p = ConnectionWatchdogPolicy()
        assertThat(p.onTick(start, unreachableSinceMs = null, lastSelfRebootAtMs = null, uptimeMs = longUp, hasNetwork = false))
            .isEqualTo(Action.NONE)
        assertThat(p.onTick(start + 5 * min, start, null, longUp, hasNetwork = false)).isEqualTo(Action.NONE)
    }

    @Test fun `ten minutes unreachable reconnects Wi-Fi once per outage`() {
        val p = ConnectionWatchdogPolicy()
        assertThat(p.onTick(start + 10 * min, start, null, longUp, hasNetwork = false)).isEqualTo(Action.RECONNECT_WIFI)
        assertThat(p.onTick(start + 11 * min, start, null, longUp, hasNetwork = false)).isEqualTo(Action.NONE)
        // A new outage gets its own reconnect.
        val next = start + hour
        assertThat(p.onTick(next + 10 * min, next, null, longUp, hasNetwork = false)).isEqualTo(Action.RECONNECT_WIFI)
    }

    @Test fun `thirty minutes unreachable reboots`() {
        val p = ConnectionWatchdogPolicy()
        assertThat(p.offlineUntil(start + 30 * min)).isEqualTo(Action.REBOOT)
    }

    @Test fun `at most one reboot every six hours, when the site's internet is simply down`() {
        val p = ConnectionWatchdogPolicy()
        val rebootedAt = start + 30 * min
        assertThat(p.offlineUntil(start + 2 * hour, lastReboot = rebootedAt)).isNotEqualTo(Action.REBOOT)
        assertThat(p.offlineUntil(rebootedAt + 6 * hour, lastReboot = rebootedAt)).isEqualTo(Action.REBOOT)
    }

    @Test fun `a unit that has just booted does not reboot straight away`() {
        val p = ConnectionWatchdogPolicy()
        assertThat(p.offlineUntil(start + 2 * hour, uptime = 5 * min)).isNotEqualTo(Action.REBOOT)
    }

    @Test fun `a unit that still has its network is never rebooted, however long the outage`() {
        val p = ConnectionWatchdogPolicy()
        (0L..(5 * hour) step min).forEach {
            assertThat(p.onTick(start + it, start, null, longUp, hasNetwork = true)).isNotEqualTo(Action.REBOOT)
        }
    }

    @Test fun `the reboot needs thirty minutes without any network, not just without the server`() {
        val p = ConnectionWatchdogPolicy()
        p.onTick(start + 25 * min, start, null, longUp, hasNetwork = true)
        // The network goes now: the server has been unreachable for 26 min, the network for 0.
        assertThat(p.onTick(start + 26 * min, start, null, longUp, hasNetwork = false)).isNotEqualTo(Action.REBOOT)
        assertThat(p.onTick(start + 55 * min, start, null, longUp, hasNetwork = false)).isNotEqualTo(Action.REBOOT)
        assertThat(p.onTick(start + 56 * min, start, null, longUp, hasNetwork = false)).isEqualTo(Action.REBOOT)
    }
}
