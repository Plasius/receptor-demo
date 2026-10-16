package hu.receptor.player.feature.sync

import com.google.common.truth.Truth.assertThat
import hu.receptor.player.core.model.ContentHash
import hu.receptor.player.core.model.LoopSlot
import hu.receptor.player.core.model.MediaRef
import hu.receptor.player.core.model.MediaType
import hu.receptor.player.core.model.PlayLogKind
import hu.receptor.player.core.model.SlotKind
import hu.receptor.player.core.time.HourBoundaries
import hu.receptor.player.testing.InMemoryPlayLogStore
import kotlinx.coroutines.test.runTest
import org.junit.Test

/**
 * What becomes billing evidence, and what deliberately does not.
 *
 * These assertions are the client half of a 97% delivery guarantee, so the bias throughout
 * is toward under-reporting: a missing play is a dispute, an invented one is a false invoice.
 */
class PlayLogRecorderTest {

    private val store = InMemoryPlayLogStore()
    private val recorder = PlayLogRecorder(store)

    private fun ref(id: String) = MediaRef(
        assetId = id, contentHash = ContentHash.parse("%064x".format(id.hashCode().toLong() and 0xffffff)),
        mediaType = MediaType.VIDEO, mimeType = "video/mp4", sizeBytes = 1,
        declaredDurationSec = 10, widthPx = 2160, heightPx = 3840,
    )

    private fun slot(
        index: Int = 0,
        kind: SlotKind = SlotKind.DIRECT,
        media: MediaRef? = ref("asset-$index"),
        fallback: MediaRef? = null,
        bookingId: String? = "booking-$index",
        campaignId: String? = null,
    ) = LoopSlot(
        slotIndex = index, startOffsetSec = index * 10, durationSec = 10, kind = kind,
        bookingId = bookingId, campaignId = campaignId, media = media, fallbackMedia = fallback,
    )

    private fun at(iso: String) = HourBoundaries.parseUtc(iso)

    @Test fun `the campaign is reported when the playlist names only a campaign`() = runTest {
        // Receptor since 2026-10-16: slots carry campaignId and no bookingId.
        recorder.record(slot(bookingId = null, campaignId = "camp-7"), at("2026-09-01T09:14:00.000Z"), 10_000, 0, atMs = 0)

        assertThat(store.all().single().campaignId).isEqualTo("camp-7")
    }

    @Test fun `a booked slot playing its creative is recorded`() = runTest {
        recorder.record(slot(), at("2026-09-01T09:14:00.000Z"), 10_000, 0, atMs = 0)

        val row = store.all().single()
        assertThat(HourBoundaries.formatUtc(row.hourStartMs)).isEqualTo("2026-09-01T09:00:00.000Z")
        assertThat(row.slotIndex).isEqualTo(0)
        assertThat(row.kind).isEqualTo(PlayLogKind.DIRECT)
        assertThat(row.campaignId).isEqualTo("booking-0")
        assertThat(row.mediaAssetId).isEqualTo("asset-0")
        assertThat(row.playCount).isEqualTo(1)
        assertThat(row.playedMs).isEqualTo(10_000)
    }

    @Test fun `an unsold slot is never recorded, even when the house creative played`() = runTest {
        recorder.record(
            slot(kind = SlotKind.EMPTY, media = null, fallback = ref("house"), bookingId = null),
            at("2026-09-01T09:14:00.000Z"), 10_000, 0, atMs = 0,
        )
        assertThat(store.all()).isEmpty()
    }

    @Test fun `an unfilled programmatic slot is never recorded`() = runTest {
        // Its proof-of-play belongs to Broadsign, not to Receptor.
        recorder.record(
            slot(index = 5, kind = SlotKind.PROGRAMMATIC, media = null, fallback = ref("house"), bookingId = null),
            at("2026-09-01T09:14:00.000Z"), 10_000, 0, atMs = 0,
        )
        assertThat(store.all()).isEmpty()
    }

    @Test fun `a sold slot with no creative is NOT recorded as delivered`() = runTest {
        // The subtle one. The house creative played, but this booking delivered nothing.
        // Recording it would let a client be billed — and a delivery guarantee be met — on
        // advertising that never aired.
        recorder.record(
            slot(media = null, fallback = ref("house")),
            at("2026-09-01T09:14:00.000Z"), 10_000, 0, atMs = 0,
        )
        assertThat(store.all()).isEmpty()
    }

    @Test fun `plays accumulate across an hour into a single row`() = runTest {
        // Six slots a minute for an hour is 360 plays, and the server's schema allows
        // exactly one row per slot-hour.
        repeat(360) { i ->
            recorder.record(slot(), at("2026-09-01T09:00:00.000Z") + i * 10_000L, 10_000, 0, atMs = 0)
        }
        val row = store.all().single()
        assertThat(row.playCount).isEqualTo(360)
        assertThat(row.playedMs).isEqualTo(3_600_000)
    }

    @Test fun `a slot is attributed to the hour it started in`() = runTest {
        // Straddling the boundary: agreed with the backend owner as start-of-play.
        recorder.record(slot(), at("2026-09-01T09:59:55.000Z"), 10_000, 0, atMs = 0)

        assertThat(HourBoundaries.formatUtc(store.all().single().hourStartMs))
            .isEqualTo("2026-09-01T09:00:00.000Z")
    }

    @Test fun `each hour and slot gets its own row`() = runTest {
        recorder.record(slot(index = 0), at("2026-09-01T09:10:00.000Z"), 10_000, 0, atMs = 0)
        recorder.record(slot(index = 1), at("2026-09-01T09:10:10.000Z"), 10_000, 0, atMs = 0)
        recorder.record(slot(index = 0), at("2026-09-01T10:10:00.000Z"), 10_000, 0, atMs = 0)

        assertThat(store.all()).hasSize(3)
    }

    @Test fun `rotation within an hour names the creative that held the most airtime`() = runTest {
        // Server-side rotation can put several creatives through one slot, but the row
        // allows only one mediaAssetId.
        repeat(10) { recorder.record(slot(media = ref("early")), at("2026-09-01T09:05:00.000Z"), 10_000, 0, 0) }
        repeat(30) { recorder.record(slot(media = ref("late")), at("2026-09-01T09:35:00.000Z"), 10_000, 0, 0) }

        val row = store.all().single()
        assertThat(row.mediaAssetId).isEqualTo("late")
        // Nothing is lost: the total still covers every play in the hour.
        assertThat(row.playCount).isEqualTo(40)
        assertThat(store.tallies(row.hourStartMs, 0)).hasSize(2)
    }

    @Test fun `errors accumulate without inflating the play count`() = runTest {
        recorder.record(slot(), at("2026-09-01T09:05:00.000Z"), 10_000, errorCount = 0, atMs = 0)
        recorder.record(slot(), at("2026-09-01T09:15:00.000Z"), 4_000, errorCount = 1, atMs = 0)

        val row = store.all().single()
        assertThat(row.playCount).isEqualTo(2)
        assertThat(row.errorCount).isEqualTo(1)
        assertThat(row.playedMs).isEqualTo(14_000)
    }

    @Test fun `totals are restated, so a repeated write cannot double count`() = runTest {
        // Absolute totals rather than increments: whatever happened, the next completed slot
        // in the hour writes the truth again.
        recorder.record(slot(), at("2026-09-01T09:05:00.000Z"), 10_000, 0, atMs = 0)
        val after1 = store.all().single().playedMs

        assertThat(after1).isEqualTo(10_000)
        assertThat(store.tallies(at("2026-09-01T09:00:00.000Z"), 0).single().playCount).isEqualTo(1)
    }
}
