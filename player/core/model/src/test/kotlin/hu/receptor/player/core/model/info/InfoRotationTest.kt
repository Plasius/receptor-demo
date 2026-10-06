package hu.receptor.player.core.model.info

import com.google.common.truth.Truth.assertThat
import hu.receptor.player.core.model.ContentHash
import hu.receptor.player.core.model.Loop
import hu.receptor.player.core.model.LoopFingerprint
import hu.receptor.player.core.model.LoopSlot
import hu.receptor.player.core.model.MediaRef
import hu.receptor.player.core.model.MediaType
import hu.receptor.player.core.model.PlaylistVersion
import hu.receptor.player.core.model.SlotKind
import org.junit.Test

/** An info screen takes part in a rotation like any other creative (spec §6a). */
class InfoRotationTest {

    private fun ref(id: String, seed: Int, type: MediaType) = MediaRef(
        assetId = id, contentHash = ContentHash.parse("%064x".format(seed)), mediaType = type,
        mimeType = if (type == MediaType.INFO) "application/vnd.receptor.info+json" else "video/mp4",
        sizeBytes = 300, declaredDurationSec = 10, widthPx = 2160, heightPx = 3840,
    )

    private val video = ref("promo", 1, MediaType.VIDEO)
    private val info = ref("info-budapest", 2, MediaType.INFO)

    private val slot = LoopSlot(
        slotIndex = 3, startOffsetSec = 30, durationSec = 10, kind = SlotKind.DIRECT,
        bookingId = "booking-3", campaignId = null, media = video, fallbackMedia = null,
        mediaRotation = listOf(video, info), mediaRotationLoops = 1,
    )

    private fun loop(vararg slots: LoopSlot) = Loop(
        fingerprint = LoopFingerprint("fp"), playlistVersion = PlaylistVersion("sha256:v"),
        slotCount = slots.size, slotDurationSec = 10, loopDurationSec = 60, slots = slots.toList(),
    )

    @Test fun `an info screen takes its turn in the rotation`() {
        val shown = (0L..3L).map { slot.mediaAt(it * 60_000L, loopDurationSec = 60)!!.assetId }

        assertThat(shown).containsExactly("promo", "info-budapest", "promo", "info-budapest").inOrder()
    }

    @Test fun `it is downloaded with the rest of the rotation`() {
        assertThat(loop(slot).requiredMedia()).contains(info)
    }

    @Test fun `a loop knows when it contains an info screen`() {
        assertThat(loop(slot).hasInfo()).isTrue()
        assertThat(loop(slot.copy(mediaRotation = listOf(video))).hasInfo()).isFalse()
    }
}
