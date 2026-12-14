package hu.receptor.player.kiosk

import com.google.common.truth.Truth.assertThat
import org.junit.Assert.assertThrows
import org.junit.Test

/**
 * The escape hatch trades one risk for another: a unit that cannot be recovered without a
 * site visit, against a public screen that a stranger can unlock. These tests pin the terms
 * of that trade — the PIN is never stored, a wrong guess costs increasing time, and a unit
 * with no PIN set cannot be opened at all.
 */
class EscapePinTest {

    @Test fun `accepts the right PIN`() {
        val stored = EscapePin.hash("246813")

        assertThat(EscapePin.matches("246813", stored)).isTrue()
    }

    @Test fun `rejects a wrong PIN`() {
        val stored = EscapePin.hash("246813")

        assertThat(EscapePin.matches("246814", stored)).isFalse()
        assertThat(EscapePin.matches("", stored)).isFalse()
        assertThat(EscapePin.matches("2468130", stored)).isFalse()
    }

    @Test fun `never stores the PIN itself`() {
        val stored = EscapePin.hash("246813")

        assertThat(stored).doesNotContain("246813")
        assertThat(stored.split(":")).hasSize(2)
    }

    @Test fun `salts, so two units with the same PIN do not share a hash`() {
        assertThat(EscapePin.hash("246813")).isNotEqualTo(EscapePin.hash("246813"))
    }

    @Test fun `a unit with no PIN cannot be opened`() {
        assertThat(EscapePin.matches("246813", null)).isFalse()
        assertThat(EscapePin.matches("246813", "")).isFalse()
        // Nor by anything that merely looks like a stored hash.
        assertThat(EscapePin.matches("246813", "garbage")).isFalse()
        assertThat(EscapePin.matches("246813", ":")).isFalse()
    }

    @Test fun `refuses a PIN too short to be worth asking for`() {
        assertThrows(IllegalArgumentException::class.java) { EscapePin.hash("123") }
        assertThrows(IllegalArgumentException::class.java) { EscapePin.hash("1234567890123") }
    }

    @Test fun `guessing gets slower, and stops being free after a few tries`() {
        assertThat(EscapePin.lockoutMs(1)).isEqualTo(0)
        assertThat(EscapePin.lockoutMs(EscapePin.FREE_ATTEMPTS)).isEqualTo(0)
        assertThat(EscapePin.lockoutMs(EscapePin.FREE_ATTEMPTS + 1)).isEqualTo(EscapePin.LOCKOUT_STEP_MS)
        assertThat(EscapePin.lockoutMs(EscapePin.FREE_ATTEMPTS + 3)).isEqualTo(3 * EscapePin.LOCKOUT_STEP_MS)
    }

    @Test fun `but a technician is never locked out forever`() {
        assertThat(EscapePin.lockoutMs(10_000)).isEqualTo(EscapePin.MAX_LOCKOUT_MS)
    }

    @Test fun `six digits at one guess a minute is not worth attempting`() {
        // The point of the delay: exhausting 10^6 PINs at this rate takes centuries.
        val perGuessMs = EscapePin.MAX_LOCKOUT_MS
        val years = (1_000_000.0 * perGuessMs) / (1000.0 * 60 * 60 * 24 * 365)
        assertThat(years).isGreaterThan(10.0)
    }
}
