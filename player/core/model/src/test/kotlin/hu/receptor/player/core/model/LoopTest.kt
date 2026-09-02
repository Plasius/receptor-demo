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
        fallback: MediaRef? = null,
        bookingId: String? = null,
    ) = LoopSlot(
        slotIndex = index, startOffsetSec = index * 10, durationSec = 10, kind = kind,
        bookingId = bookingId, campaignId = null, media = media, fallbackMedia = fallback,
    )

    @Test
    fun `a direct slot with media resolves to that media`() {
        val m = ref("a", hash(1))
        assertThat(slot(0, SlotKind.DIRECT, media = m).item)
            .isEqualTo(ResolvedItem.Media(m))
    }

    @Test
    fun `a direct slot with no creative falls back, and is not reportable`() {
        // Reachable state the spec's example does not suggest: Booking.mediaAssetId is
        // nullable, so kind=direct can arrive with media=null and a house creative.
        val fb = ref("house", hash(2))
        val s = slot(0, SlotKind.DIRECT, media = null, fallback = fb, bookingId = "bk1")

        assertThat(s.item).isEqualTo(ResolvedItem.Media(fb))
        // The booking delivered nothing; recording the house creative against it would
        // corrupt the 97% delivery evidence.
        assertThat(s.isReportable).isFalse()
    }

    @Test
    fun `empty and programmatic slots play the house creative but never report`() {
        val fb = ref("house", hash(3))
        assertThat(slot(2, SlotKind.EMPTY, fallback = fb).isReportable).isFalse()
        assertThat(slot(5, SlotKind.PROGRAMMATIC, fallback = fb).isReportable).isFalse()
        assertThat(slot(2, SlotKind.EMPTY, fallback = fb).item).isEqualTo(ResolvedItem.Media(fb))
    }

    @Test
    fun `a slot with neither creative shows black`() {
        assertThat(slot(2, SlotKind.EMPTY).item).isEqualTo(ResolvedItem.Black)
    }

    @Test
    fun `requiredMedia deduplicates by content hash, not by asset id`() {
        // The same house creative is repeated on every unfilled slot, and two asset ids
        // can share bytes. Downloading either twice is exactly the budget bug.
        val shared = hash(4)
        val loop = Loop(
            fingerprint = LoopFingerprint("f"),
            playlistVersion = PlaylistVersion("sha256:v"),
            slotCount = 3, slotDurationSec = 10, loopDurationSec = 30,
            slots = listOf(
                slot(0, SlotKind.DIRECT, media = ref("id-a", shared)),
                slot(1, SlotKind.EMPTY, fallback = ref("id-b", shared)),
                slot(2, SlotKind.EMPTY, fallback = ref("id-c", shared)),
            ),
        )
        assertThat(loop.requiredMedia()).hasSize(1)
    }

    @Test
    fun `fingerprint changes when only the fallback creative changes`() {
        // The gap this type exists to close: the server's playlistVersion excludes
        // fallbackMedia, so this pair would otherwise look identical.
        val version = PlaylistVersion("sha256:unchanged")
        val booked = ref("booked", hash(5))

        val before = listOf(slot(0, SlotKind.DIRECT, media = booked),
                            slot(1, SlotKind.EMPTY, fallback = ref("house", hash(6))))
        val after = listOf(slot(0, SlotKind.DIRECT, media = booked),
                           slot(1, SlotKind.EMPTY, fallback = ref("house", hash(7))))

        assertThat(LoopFingerprint.of(version, before))
            .isNotEqualTo(LoopFingerprint.of(version, after))
    }

    @Test
    fun `fingerprint is stable across slot ordering`() {
        val version = PlaylistVersion("sha256:v")
        val a = slot(0, SlotKind.EMPTY, fallback = ref("h", hash(8)))
        val b = slot(1, SlotKind.EMPTY, fallback = ref("h", hash(9)))
        assertThat(LoopFingerprint.of(version, listOf(a, b)))
            .isEqualTo(LoopFingerprint.of(version, listOf(b, a)))
    }
}
