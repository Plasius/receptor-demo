package hu.receptor.player.core.time

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ClockSanityTest {

    @Test
    fun `rejects the dead-RTC 1970 boot`() {
        // The failure this guard exists for: every HTTPS call fails certificate
        // validation until NTP syncs, and the errors look like network or auth problems.
        assertThat(ClockSanity.isPlausible(0L)).isFalse()
        assertThat(ClockSanity.isPlausible(86_400_000L)).isFalse()
    }

    @Test
    fun `accepts a plausible present`() {
        assertThat(ClockSanity.isPlausible(1_788_000_000_000L)).isTrue()
    }

    @Test
    fun `rejects an absurd future which breaks TLS the other way`() {
        assertThat(ClockSanity.isPlausible(5_000_000_000_000L)).isFalse()
    }
}
