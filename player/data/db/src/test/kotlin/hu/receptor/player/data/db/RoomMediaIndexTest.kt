package hu.receptor.player.data.db

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import hu.receptor.player.core.model.ContentHash
import hu.receptor.player.data.media.CacheState
import hu.receptor.player.data.media.CachedMedia
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Verifies the Room adapter's mapping and query semantics against a real SQLite database.
 *
 * The cache *behaviour* is proven in `:data:media` against an in-memory index, which is why
 * that suite can afford to simulate a month. What is left to check here is that rows survive
 * a round trip intact and that `findVerified` really does exclude non-verified states —
 * because returning a CORRUPT row from that query would hand the player unusable bytes.
 */
@RunWith(RobolectricTestRunner::class)
class RoomMediaIndexTest {

    private lateinit var db: PlayerDatabase
    private lateinit var index: RoomMediaIndex

    private val hash = ContentHash.parse("9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08")

    @Before fun setUp() {
        db = Room.inMemoryDatabaseBuilder(
            ApplicationProvider.getApplicationContext(), PlayerDatabase::class.java,
        ).allowMainThreadQueries().build()
        index = RoomMediaIndex(db.cachedMedia())
    }

    @After fun tearDown() = db.close()

    private fun record(state: CacheState = CacheState.VERIFIED) = CachedMedia(
        contentHash = hash,
        lastKnownAssetId = "asset-1",
        sizeBytes = 31_000_000,
        mimeType = "video/mp4",
        state = state,
        verifiedAtMs = 1_000,
        lastReferencedAtMs = 2_000,
        firstSeenAtMs = 500,
    )

    @Test fun `a record round-trips unchanged`() = runTest {
        index.upsert(record())
        assertThat(index.find(hash)).isEqualTo(record())
    }

    @Test fun `findVerified excludes anything not verified`() = runTest {
        // The query that decides whether bytes reach the screen. A CORRUPT or UNAVAILABLE
        // row must never satisfy it.
        for (state in listOf(CacheState.CORRUPT, CacheState.UNAVAILABLE)) {
            index.upsert(record(state))
            assertThat(index.findVerified(hash)).isNull()
            assertThat(index.find(hash)).isNotNull()
        }
        index.upsert(record(CacheState.VERIFIED))
        assertThat(index.findVerified(hash)).isNotNull()
    }

    @Test fun `upsert replaces rather than duplicating`() = runTest {
        index.upsert(record())
        index.upsert(record().copy(lastKnownAssetId = "asset-2"))

        assertThat(index.all()).hasSize(1)
        assertThat(index.find(hash)!!.lastKnownAssetId).isEqualTo("asset-2")
    }

    @Test fun `touch updates only the reference time`() = runTest {
        index.upsert(record())
        index.touch(hash, 9_999)

        val row = index.find(hash)!!
        assertThat(row.lastReferencedAtMs).isEqualTo(9_999)
        assertThat(row.verifiedAtMs).isEqualTo(1_000)
        assertThat(row.state).isEqualTo(CacheState.VERIFIED)
    }

    @Test fun `delete removes the row`() = runTest {
        index.upsert(record())
        index.delete(hash)
        assertThat(index.find(hash)).isNull()
    }

    @Test fun `an unrecognised state degrades to CORRUPT rather than crashing`() = runTest {
        // A row written by a future version, or corrupted on disk. Treating it as CORRUPT
        // means the creative is re-fetched; throwing would take the screen down.
        db.cachedMedia().upsert(
            CachedMediaEntity(
                contentHash = hash.hex, lastKnownAssetId = "a", sizeBytes = 1,
                mimeType = "video/mp4", state = "SOMETHING_NEW", verifiedAtMs = null,
                lastReferencedAtMs = 0, firstSeenAtMs = 0, unavailableUntilMs = null,
            )
        )
        assertThat(index.find(hash)!!.state).isEqualTo(CacheState.CORRUPT)
        assertThat(index.findVerified(hash)).isNull()
    }
}
