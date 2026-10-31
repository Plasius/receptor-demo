package hu.receptor.player.provisioning

import com.google.common.truth.Truth.assertThat
import hu.receptor.player.provisioning.ConnectionWatchdogPolicy.Action
import org.junit.Test

class ConnectionWatchdogPolicyTest {

    private val min = 60_000L
    private val hour = 60 * min
    private val start = 1_000_000_000_000L
    private val longUp = 10 * hour

    @Test fun `a reachable or unregistered unit is left alone`() {
        val p = ConnectionWatchdogPolicy()
        assertThat(p.onTick(start, unreachableSinceMs = null, lastSelfRebootAtMs = null, uptimeMs = longUp))
            .isEqualTo(Action.NONE)
        assertThat(p.onTick(start + 5 * min, start, null, longUp)).isEqualTo(Action.NONE)
    }

    @Test fun `ten minutes unreachable reconnects Wi-Fi once per outage`() {
        val p = ConnectionWatchdogPolicy()
        assertThat(p.onTick(start + 10 * min, start, null, longUp)).isEqualTo(Action.RECONNECT_WIFI)
        assertThat(p.onTick(start + 11 * min, start, null, longUp)).isEqualTo(Action.NONE)
        // A new outage gets its own reconnect.
        val next = start + hour
        assertThat(p.onTick(next + 10 * min, next, null, longUp)).isEqualTo(Action.RECONNECT_WIFI)
    }

    @Test fun `thirty minutes unreachable reboots`() {
        val p = ConnectionWatchdogPolicy()
        assertThat(p.onTick(start + 30 * min, start, null, longUp)).isEqualTo(Action.REBOOT)
    }

    @Test fun `at most one reboot every three hours, when the site's internet is simply down`() {
        val p = ConnectionWatchdogPolicy()
        val rebootedAt = start + 30 * min
        assertThat(p.onTick(start + 2 * hour, start, rebootedAt, longUp)).isNotEqualTo(Action.REBOOT)
        assertThat(p.onTick(rebootedAt + 3 * hour, start, rebootedAt, longUp)).isEqualTo(Action.REBOOT)
    }

    @Test fun `a unit that has just booted does not reboot straight away`() {
        val p = ConnectionWatchdogPolicy()
        assertThat(p.onTick(start + 2 * hour, start, null, uptimeMs = 5 * min)).isNotEqualTo(Action.REBOOT)
    }
}
