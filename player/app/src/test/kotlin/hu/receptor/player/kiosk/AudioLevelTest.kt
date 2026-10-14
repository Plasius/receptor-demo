package hu.receptor.player.kiosk

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class AudioLevelTest {
    @Test fun `percent maps onto the panel's own range`() {
        assertThat(AudioLevel.index(100, 15)).isEqualTo(15)
        assertThat(AudioLevel.index(50, 15)).isEqualTo(8)
        assertThat(AudioLevel.index(60, 100)).isEqualTo(60)
    }

    @Test fun `out of range is clamped, never louder than the panel allows`() {
        assertThat(AudioLevel.index(250, 15)).isEqualTo(15)
        assertThat(AudioLevel.index(-5, 15)).isEqualTo(0)
        assertThat(AudioLevel.index(50, 0)).isEqualTo(0)
    }
}
