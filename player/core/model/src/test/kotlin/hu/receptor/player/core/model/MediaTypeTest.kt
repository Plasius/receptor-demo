package hu.receptor.player.core.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class MediaTypeTest {

    @Test fun `info maps to INFO`() {
        assertThat(MediaType.fromWire("info")).isEqualTo(MediaType.INFO)
        assertThat(MediaType.fromWire("INFO")).isEqualTo(MediaType.INFO)
    }

    @Test fun `image still maps to IMAGE`() {
        assertThat(MediaType.fromWire("image")).isEqualTo(MediaType.IMAGE)
    }

    @Test fun `anything else is still video, the safe default`() {
        assertThat(MediaType.fromWire("video")).isEqualTo(MediaType.VIDEO)
        assertThat(MediaType.fromWire("hologram")).isEqualTo(MediaType.VIDEO)
        assertThat(MediaType.fromWire("")).isEqualTo(MediaType.VIDEO)
    }
}
