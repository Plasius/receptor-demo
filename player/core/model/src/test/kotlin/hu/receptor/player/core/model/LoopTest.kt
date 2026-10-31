package hu.receptor.player.core.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class LoopTest {

    private fun hash(seed: Int) =
        ContentHash.parse(seed.toString().repeat(64).take(64).map { "abcdef0123456789"[it.code % 16] }.joinToString(""))

    private fun ref(id: String, h: ContentHash) = MediaRef(
        assetId = id, contentHash = h, mediaType = MediaType.VIDEO,
        mimeType = "video/mp4", sizeBytes = 31_000_000, declaredDurationSec = 10,
        widthPx = 2160, heightPx = 3840,
    )

    private fun slot(
        index: Int,
        kind: SlotKind,
        media: MediaRef? = null,
        bookingId: String? = null,
    ) = LoopSlot(
        slotIndex = index, startOffsetSec = index * 10, durationSec = 10, kind = kind,
        bookingId = bookingId, campaignId = null, media = media,
    )

    @Test
    fun `a direct slot with media resolves to that media`() {
        val m = ref("a", hash(1))
        assertThat(slot(0, SlotKind.DIRECT, media = m).item)
            .isEqualTo(ResolvedItem.Media(m))
    }

    @Test
    fun `a slot with neither creative shows black`() {
        assertThat(slot(2, SlotKind.EMPTY).item).isEqualTo(ResolvedItem.Black)
    }

    @Test
    fun `a direct slot with no creative shows black and is not reportable`() {
        val s = slot(0, SlotKind.DIRECT, media = null, bookingId = "bk1")

        assertThat(s.item).isEqualTo(ResolvedItem.Black)
        assertThat(s.isReportable).isFalse()
    }

    @Test
    fun `requiredMedia deduplicates by content hash, not by asset id`() {
        // Two asset ids can share bytes. Downloading them twice is exactly the budget bug.
        val shared = hash(4)
        val loop = Loop(
            fingerprint = LoopFingerprint("f"),
            playlistVersion = PlaylistVersion("sha256:v"),
            slotCount = 2, slotDurationSec = 10, loopDurationSec = 20,
            slots = listOf(
                slot(0, SlotKind.DIRECT, media = ref("id-a", shared)),
                slot(1, SlotKind.DIRECT, media = ref("id-b", shared)),
            ),
        )
        assertThat(loop.requiredMedia()).hasSize(1)
    }

    @Test
    fun `fingerprint is stable across slot ordering`() {
        val version = PlaylistVersion("sha256:v")
        val a = slot(0, SlotKind.DIRECT, media = ref("h", hash(8)))
        val b = slot(1, SlotKind.DIRECT, media = ref("h", hash(9)))
        assertThat(LoopFingerprint.of(version, listOf(a, b)))
            .isEqualTo(LoopFingerprint.of(version, listOf(b, a)))
    }
}
