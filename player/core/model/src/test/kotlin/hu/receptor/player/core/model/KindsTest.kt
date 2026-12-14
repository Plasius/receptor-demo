package hu.receptor.player.core.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class KindsTest {

    @Test
    fun `play-log kinds are exactly what the endpoint accepts`() {
        // docs/spec-notes.md §6: the playlog enum is direct|programmatic|fallback.
        // Sending "empty" 422s the whole batch, so no EMPTY member may exist here.
        assertThat(PlayLogKind.entries.map { it.wire })
            .containsExactly("direct", "programmatic", "fallback")
        assertThat(PlayLogKind.entries.none { it.name == "EMPTY" }).isTrue()
    }

    @Test
    fun `unknown slot kinds degrade to empty rather than being claimed`() {
        assertThat(SlotKind.fromWire("direct")).isEqualTo(SlotKind.DIRECT)
        assertThat(SlotKind.fromWire("programmatic")).isEqualTo(SlotKind.PROGRAMMATIC)
        assertThat(SlotKind.fromWire("empty")).isEqualTo(SlotKind.EMPTY)
        assertThat(SlotKind.fromWire("something-new")).isEqualTo(SlotKind.EMPTY)
    }

    @Test
    fun `unknown media types are treated as video`() {
        // The video path renders a still correctly; the image path cannot decode a stream.
        assertThat(MediaType.fromWire("image")).isEqualTo(MediaType.IMAGE)
        assertThat(MediaType.fromWire("video")).isEqualTo(MediaType.VIDEO)
        assertThat(MediaType.fromWire("")).isEqualTo(MediaType.VIDEO)
    }
}
