package hu.receptor.player.feature.update

import com.google.common.truth.Truth.assertThat
import org.junit.Test
import java.time.ZoneId
import java.time.ZonedDateTime

class InstallWindowTest {

    private val budapest = ZoneId.of("Europe/Budapest")
    private fun at(hour: Int, minute: Int = 0) =
        ZonedDateTime.of(2026, 9, 10, hour, minute, 0, 0, budapest).toInstant().toEpochMilli()

    private val window = InstallWindow(startHour = 3, endHour = 5)

    @Test
    fun `open only inside its local hours`() {
        assertThat(window.isOpen(at(2, 59), budapest)).isFalse()
        assertThat(window.isOpen(at(3, 0), budapest)).isTrue()
        assertThat(window.isOpen(at(4, 59), budapest)).isTrue()
        assertThat(window.isOpen(at(5, 0), budapest)).isFalse()
    }

    @Test
    fun `time until the window opens, across midnight`() {
        assertThat(window.msUntilOpen(at(12, 0), budapest)).isEqualTo(15 * 3_600_000L)
        assertThat(window.msUntilOpen(at(2, 30), budapest)).isEqualTo(30 * 60_000L)
        assertThat(window.msUntilOpen(at(3, 30), budapest)).isEqualTo(0)
    }

    @Test
    fun `a window may wrap past midnight`() {
        val night = InstallWindow(startHour = 23, endHour = 2)
        assertThat(night.isOpen(at(23, 30), budapest)).isTrue()
        assertThat(night.isOpen(at(1, 30), budapest)).isTrue()
        assertThat(night.isOpen(at(12, 0), budapest)).isFalse()
    }
}
