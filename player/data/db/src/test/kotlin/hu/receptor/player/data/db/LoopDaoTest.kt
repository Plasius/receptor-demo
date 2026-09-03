package hu.receptor.player.data.db

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class LoopDaoTest {

    private lateinit var db: PlayerDatabase

    @Before fun setUp() {
        db = Room.inMemoryDatabaseBuilder(
            ApplicationProvider.getApplicationContext(), PlayerDatabase::class.java,
        ).allowMainThreadQueries().build()
    }

    @After fun tearDown() = db.close()

    private fun snapshot(fp: String, version: String, state: String, fetchedAtMs: Long = 0) =
        LoopSnapshotEntity(
            fingerprint = fp, playlistVersion = version, generatedAtIso = "2026-09-01T10:00:00.000Z",
            fetchedAtMs = fetchedAtMs, slotCount = 6, slotDurationSec = 10, loopDurationSec = 60,
            playsPerHourPerSlot = 60.0, rawJson = "{}", state = state,
        )

    @Test fun `promoting a loop leaves exactly one active`() = runTest {
        // "Never play a partially downloaded loop" only holds if the promotion is atomic:
        // two ACTIVE rows, or none, would both be unrecoverable at playout time.
        val dao = db.loops()
        dao.insertSnapshot(snapshot("fp-1", "sha256:v1", LoopState.ACTIVE))
        dao.insertSnapshot(snapshot("fp-2", "sha256:v2", LoopState.PENDING))

        dao.promote("fp-2")

        assertThat(dao.snapshotInState(LoopState.ACTIVE)!!.fingerprint).isEqualTo("fp-2")
        assertThat(dao.snapshotInState(LoopState.RETIRED)!!.fingerprint).isEqualTo("fp-1")
    }

    @Test fun `two loops sharing a playlistVersion are distinct rows`() = runTest {
        // The reason the key is the local fingerprint, not the server's playlistVersion:
        // that version excludes fallbackMedia, so one version can describe two real loops.
        val dao = db.loops()
        dao.insertSnapshot(snapshot("fp-a", "sha256:same", LoopState.RETIRED))
        dao.insertSnapshot(snapshot("fp-b", "sha256:same", LoopState.ACTIVE))

        assertThat(dao.snapshotInState(LoopState.ACTIVE)!!.fingerprint).isEqualTo("fp-b")
        assertThat(dao.snapshotInState(LoopState.RETIRED)!!.fingerprint).isEqualTo("fp-a")
    }

    @Test fun `slots round-trip in slot order`() = runTest {
        val dao = db.loops()
        dao.insertSnapshot(snapshot("fp", "sha256:v", LoopState.PENDING))
        dao.insertSlots(
            listOf(2, 0, 1).map { i ->
                LoopSlotEntity(
                    fingerprint = "fp", slotIndex = i, startOffsetSec = i * 10, durationSec = 10,
                    kind = "direct", bookingId = "bk-$i", campaignId = null,
                    mediaAssetId = "asset-$i", mediaContentHash = "%064d".format(i),
                    mediaMimeType = "video/mp4", mediaType = "video", mediaSizeBytes = 1,
                    mediaDurationSec = 10, mediaWidthPx = 2160, mediaHeightPx = 3840,
                    fallbackAssetId = null, fallbackContentHash = null, fallbackMimeType = null,
                    fallbackMediaType = null, fallbackSizeBytes = null, fallbackDurationSec = null,
                    fallbackWidthPx = null, fallbackHeightPx = null,
                )
            }
        )
        assertThat(dao.slots("fp").map { it.slotIndex }).containsExactly(0, 1, 2).inOrder()
        // mediaAssetId is what the play log reports back, so it must survive verbatim.
        assertThat(dao.slots("fp").map { it.mediaAssetId })
            .containsExactly("asset-0", "asset-1", "asset-2").inOrder()
    }

    @Test fun `retired loops are purged only after the grace period`() = runTest {
        val dao = db.loops()
        dao.insertSnapshot(snapshot("old", "sha256:v1", LoopState.RETIRED, fetchedAtMs = 1_000))
        dao.insertSnapshot(snapshot("recent", "sha256:v2", LoopState.RETIRED, fetchedAtMs = 9_000))

        dao.purgeRetiredBefore(cutoffMs = 5_000)

        assertThat(dao.snapshotInState(LoopState.RETIRED)!!.fingerprint).isEqualTo("recent")
    }
}
