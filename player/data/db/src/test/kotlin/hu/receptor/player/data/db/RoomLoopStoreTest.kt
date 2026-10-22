package hu.receptor.player.data.db

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import hu.receptor.player.core.model.ContentHash
import hu.receptor.player.core.model.Loop
import hu.receptor.player.core.model.LoopFingerprint
import hu.receptor.player.core.model.LoopSlot
import hu.receptor.player.core.model.MediaRef
import hu.receptor.player.core.model.MediaType
import hu.receptor.player.core.model.PlaylistVersion
import hu.receptor.player.core.model.SlotKind
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The loop store is what makes "keeps playing the last downloaded loop" true when the
 * network is down. Without it a unit that reboots during an outage shows black
 * indefinitely — the exact case the offline requirement exists for, and the one where
 * nobody is watching.
 */
@RunWith(RobolectricTestRunner::class)
class RoomLoopStoreTest {

    private lateinit var db: PlayerDatabase
    private lateinit var store: RoomLoopStore

    @Before fun setUp() {
        db = Room.inMemoryDatabaseBuilder(
            ApplicationProvider.getApplicationContext(), PlayerDatabase::class.java,
        ).allowMainThreadQueries().build()
        store = RoomLoopStore(db.loops())
    }

    @After fun tearDown() = db.close()

    private fun ref(id: String, seed: Int, type: MediaType = MediaType.VIDEO) = MediaRef(
        assetId = id, contentHash = ContentHash.parse("%064x".format(seed)),
        mediaType = type, mimeType = "video/mp4", sizeBytes = 31_000_000,
        declaredDurationSec = 10, widthPx = 2160, heightPx = 3840,
    )

    private fun loop(fp: String, slots: List<LoopSlot>) = Loop(
        fingerprint = LoopFingerprint(fp),
        playlistVersion = PlaylistVersion("sha256:v-$fp"),
        slotCount = slots.size, slotDurationSec = 10,
        loopDurationSec = slots.size * 10, slots = slots,
    )

    private fun slot(i: Int, kind: SlotKind, media: MediaRef?, fallback: MediaRef? = null) =
        LoopSlot(
            slotIndex = i, startOffsetSec = i * 10, durationSec = 10, kind = kind,
            bookingId = if (kind == SlotKind.DIRECT) "booking-$i" else null,
            campaignId = null, media = media, fallbackMedia = fallback,
        )

    @Test fun `a stored loop round-trips exactly`() = runTest {
        val original = loop(
            "fp-1",
            listOf(
                slot(0, SlotKind.DIRECT, ref("booked", 1)),
                slot(1, SlotKind.EMPTY, null, ref("house", 2)),
                slot(2, SlotKind.PROGRAMMATIC, null, ref("house", 2)),
                slot(3, SlotKind.DIRECT, null, ref("house", 2)),   // sold, no creative
                slot(4, SlotKind.EMPTY, null, null),               // black
                slot(5, SlotKind.DIRECT, ref("still", 3, MediaType.IMAGE)),
            ),
        )

        store.saveActive(original, rawJson = "{}", atMs = 1_000)

        // Fingerprint recomputed from what was restored, never trusted from storage.
        assertThat(store.loadActive())
            .isEqualTo(original.copy(fingerprint = LoopFingerprint.of(original.playlistVersion, original.slots)))
    }

    @Test fun `the playlist JSON as received is kept for the restart`() = runTest {
        store.saveActive(loop("fp-1", listOf(slot(0, SlotKind.DIRECT, ref("a", 1)))), rawJson = "{\"raw\":1}", atMs = 1_000)

        assertThat(store.loadActiveRawJson()).isEqualTo("{\"raw\":1}")
    }

    @Test fun `a restored loop missing its rotation never claims the original fingerprint`() = runTest {
        // The columns cannot hold a rotation list. If the restored loop kept the original
        // fingerprint, the next poll would look unchanged and the rotation would never return.
        val rotating = slot(0, SlotKind.DIRECT, ref("a1", 1)).copy(mediaRotation = listOf(ref("a1", 1), ref("a2", 2)))
        val version = hu.receptor.player.core.model.PlaylistVersion("sha256:v")
        val original = loop("ignored", listOf(rotating)).copy(fingerprint = LoopFingerprint.of(version, listOf(rotating)), playlistVersion = version)
        store.saveActive(original, rawJson = "", atMs = 1_000)

        assertThat(store.loadActive()!!.fingerprint).isNotEqualTo(original.fingerprint)
    }

    @Test fun `mediaAssetId survives verbatim, since the play log must report it back`() = runTest {
        val original = loop("fp-1", listOf(slot(0, SlotKind.DIRECT, ref("clx-exact-id", 7))))
        store.saveActive(original, "{}", 1_000)

        assertThat(store.loadActive()!!.slots[0].media!!.assetId).isEqualTo("clx-exact-id")
    }

    @Test fun `saving a new loop replaces the active one`() = runTest {
        store.saveActive(loop("fp-old", listOf(slot(0, SlotKind.DIRECT, ref("a", 1)))), "{}", 1_000)
        store.saveActive(loop("fp-new", listOf(slot(0, SlotKind.DIRECT, ref("b", 2)))), "{}", 2_000)

        assertThat(store.loadActive()!!.slots.single().media!!.assetId).isEqualTo("b")
    }

    @Test fun `a device that has never downloaded a loop has nothing to resume`() = runTest {
        assertThat(store.loadActive()).isNull()
    }

    @Test fun `reportable slots survive the round trip`() = runTest {
        // Phase 4 decides play-log rows from this. A slot that came back as reportable
        // when it was not would put a booking's name against delivery it never received.
        val original = loop(
            "fp-1",
            listOf(
                slot(0, SlotKind.DIRECT, ref("booked", 1)),
                slot(1, SlotKind.DIRECT, null, ref("house", 2)),
                slot(2, SlotKind.EMPTY, null, ref("house", 2)),
            ),
        )
        store.saveActive(original, "{}", 1_000)

        assertThat(store.loadActive()!!.slots.map { it.isReportable })
            .containsExactly(true, false, false).inOrder()
    }
}
