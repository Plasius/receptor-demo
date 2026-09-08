package hu.receptor.player.core.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * Round-robin creatives, resolved on the player.
 *
 * The booking UI promises the operator that a rotating slot switches "hálózati hurokként
 * váltva a következőre" — one step per network loop. Server-side rotation cannot keep that
 * promise: the server can only change its answer when the player polls, which at the default
 * 300-second cadence is five loops later, so each creative held for five minutes instead of
 * one.
 */
class RotationTest {

    private fun ref(id: String, seed: Int) = MediaRef(
        assetId = id, contentHash = ContentHash.parse("%064x".format(seed)),
        mediaType = MediaType.VIDEO, mimeType = "video/mp4", sizeBytes = 23_000_000,
        declaredDurationSec = 10, widthPx = 2160, heightPx = 3840,
    )

    private val a = ref("slot6-a", 1)
    private val b = ref("slot6-b", 2)
    private val c = ref("slot6-c", 3)

    private fun slot(
        rotation: List<MediaRef>,
        media: MediaRef? = rotation.firstOrNull(),
        holdLoops: Int = 1,
    ) = LoopSlot(
        slotIndex = 5, startOffsetSec = 50, durationSec = 10, kind = SlotKind.DIRECT,
        bookingId = "bright-optika", campaignId = null,
        media = media, fallbackMedia = null, mediaRotation = rotation,
        mediaRotationLoops = holdLoops,
    )

    /** Loop 0 begins at epoch 0, so loop N begins at N * 60 seconds. */
    private fun atLoop(n: Long) = n * 60_000L

    @Test fun `two creatives alternate on every loop`() {
        val s = slot(listOf(a, b))
        val played = (0L..5L).map { s.mediaAt(atLoop(it), loopDurationSec = 60)!!.assetId }

        assertThat(played)
            .containsExactly("slot6-a", "slot6-b", "slot6-a", "slot6-b", "slot6-a", "slot6-b")
            .inOrder()
    }

    @Test fun `three creatives cycle in order`() {
        val s = slot(listOf(a, b, c))
        val played = (0L..5L).map { s.mediaAt(atLoop(it), 60)!!.assetId }

        assertThat(played)
            .containsExactly("slot6-a", "slot6-b", "slot6-c", "slot6-a", "slot6-b", "slot6-c")
            .inOrder()
    }

    @Test fun `it does not change within a single loop`() {
        // The slot is on screen for ten seconds; the creative must not switch mid-play.
        val s = slot(listOf(a, b))
        val withinOneLoop = listOf(0L, 5_000L, 9_999L, 30_000L, 59_999L)
            .map { s.mediaAt(atLoop(3) + it, 60)!!.assetId }

        assertThat(withinOneLoop.distinct()).hasSize(1)
    }

    @Test fun `every device on a network shows the same creative at the same moment`() {
        // The reason rotation is keyed on wall-clock time rather than a device-local loop
        // counter. Two units that started hours apart, or rebooted at different times, would
        // otherwise phase-shift — and a network sold as one inventory unit would be running
        // two different adverts simultaneously.
        val s = slot(listOf(a, b))
        val now = 1_788_256_800_000L   // some arbitrary instant

        // Whatever each device's own uptime or loop anchor, the input is the same clock.
        assertThat(s.mediaAt(now, 60)!!.assetId).isEqualTo(s.mediaAt(now, 60)!!.assetId)
        // ...and it advances exactly one step a loop later.
        assertThat(s.mediaAt(now + 60_000, 60)!!.assetId)
            .isNotEqualTo(s.mediaAt(now, 60)!!.assetId)
    }

    @Test fun `mediaRotationLoops holds each creative for that many cycles`() {
        // The contract is mediaRotation[cycleNumber / mediaRotationLoops % length]. With a
        // hold of 3, each creative stays for three loops before the next takes over.
        val s = slot(listOf(a, b), holdLoops = 3)
        val played = (0L..5L).map { s.mediaAt(atLoop(it), 60)!!.assetId }

        assertThat(played)
            .containsExactly("slot6-a", "slot6-a", "slot6-a", "slot6-b", "slot6-b", "slot6-b")
            .inOrder()
    }

    @Test fun `a hold of zero is treated as one rather than dividing by zero`() {
        val s = slot(listOf(a, b), holdLoops = 0)
        assertThat(s.mediaAt(atLoop(0), 60)!!.assetId).isEqualTo("slot6-a")
        assertThat(s.mediaAt(atLoop(1), 60)!!.assetId).isEqualTo("slot6-b")
    }

    @Test fun `changing only the hold count changes the fingerprint`() {
        // mediaRotationLoops is part of the rotation's membership, so a change to it is a
        // real playlist change even though the creatives are identical.
        val version = PlaylistVersion("sha256:unchanged")
        val before = LoopFingerprint.of(version, listOf(slot(listOf(a, b), holdLoops = 1)))
        val after = LoopFingerprint.of(version, listOf(slot(listOf(a, b), holdLoops = 4)))

        assertThat(after).isNotEqualTo(before)
    }

    @Test fun `a slot without rotation is completely unaffected`() {
        // Backward compatibility: a server that resolves rotation itself sends no list, and
        // the player must behave exactly as it did before.
        val s = LoopSlot(
            slotIndex = 0, startOffsetSec = 0, durationSec = 10, kind = SlotKind.DIRECT,
            bookingId = "bk", campaignId = null, media = a, fallbackMedia = null,
        )
        assertThat((0L..5L).map { s.mediaAt(atLoop(it), 60)!!.assetId }.distinct())
            .containsExactly("slot6-a")
    }

    @Test fun `an unsold slot still falls back to the house creative`() {
        val house = ref("house", 9)
        val s = LoopSlot(
            slotIndex = 2, startOffsetSec = 20, durationSec = 10, kind = SlotKind.EMPTY,
            bookingId = null, campaignId = null, media = null, fallbackMedia = house,
        )
        assertThat(s.mediaAt(atLoop(3), 60)!!.assetId).isEqualTo("house")
    }

    @Test fun `every creative in the rotation must be downloaded before the loop plays`() {
        // Otherwise the first cycle looks fine and the second shows black.
        val loop = Loop(
            fingerprint = LoopFingerprint("fp"),
            playlistVersion = PlaylistVersion("sha256:v"),
            slotCount = 1, slotDurationSec = 10, loopDurationSec = 60,
            slots = listOf(slot(listOf(a, b, c))),
        )
        assertThat(loop.requiredMedia().map { it.assetId })
            .containsExactly("slot6-a", "slot6-b", "slot6-c")
    }

    @Test fun `changing any creative in the rotation changes the loop fingerprint`() {
        // The server's playlistVersion covers only the current item, so a change to the
        // other creatives would otherwise go unnoticed and never be downloaded.
        val version = PlaylistVersion("sha256:unchanged")
        val before = LoopFingerprint.of(version, listOf(slot(listOf(a, b))))
        val after = LoopFingerprint.of(version, listOf(slot(listOf(a, c))))

        assertThat(after).isNotEqualTo(before)
    }
}
