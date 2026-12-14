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

    @Test fun `a level set with the remote comes back as exactly the same step`() {
        // What keepMaintenanceVolume stores must reproduce the step the technician chose,
        // or every re-lock would nudge the volume.
        for (max in listOf(7, 15, 30, 100)) {
            for (step in 0..max) {
                assertThat(AudioLevel.index(AudioLevel.percent(step, max), max)).isEqualTo(step)
            }
        }
    }

    @Test fun `stream index to percent`() {
        assertThat(AudioLevel.percent(44, 100)).isEqualTo(44)
        assertThat(AudioLevel.percent(15, 15)).isEqualTo(100)
        assertThat(AudioLevel.percent(0, 15)).isEqualTo(0)
        assertThat(AudioLevel.percent(3, 0)).isEqualTo(0)
    }

    @Test fun `brightness maps linearly onto 0 to 255`() {
        assertThat(BrightnessLevel.value(10)).isEqualTo(26)
        assertThat(BrightnessLevel.value(50)).isEqualTo(128)
        assertThat(BrightnessLevel.value(100)).isEqualTo(255)
        assertThat(BrightnessLevel.percent(128)).isEqualTo(50)
        assertThat(BrightnessLevel.percent(26)).isEqualTo(10)
    }
}
