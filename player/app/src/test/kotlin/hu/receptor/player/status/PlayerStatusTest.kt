package hu.receptor.player.status

import com.google.common.truth.Truth.assertThat
import org.junit.After
import org.junit.Test

class PlayerStatusTest {

    private val hour = 60 * 60_000L

    @After fun tearDown() { PlayerStatus.lastPlaybackError = null }

    @Test fun `an error stays for the clean period, then clears`() {
        PlayerStatus.lastPlaybackError = "DECODER_ERROR: x"
        val now = System.currentTimeMillis()

        PlayerStatus.clearPlaybackErrorAfter(hour, now + hour - 60_000)
        assertThat(PlayerStatus.lastPlaybackError).isNotNull()

        PlayerStatus.clearPlaybackErrorAfter(hour, now + hour + 60_000)
        assertThat(PlayerStatus.lastPlaybackError).isNull()
    }

    @Test fun `a new error restarts the clean period`() {
        PlayerStatus.lastPlaybackError = "first"
        val now = System.currentTimeMillis()
        PlayerStatus.lastPlaybackError = "second"

        PlayerStatus.clearPlaybackErrorAfter(hour, now + hour - 60_000)
        assertThat(PlayerStatus.lastPlaybackError).isEqualTo("second")
    }
}
