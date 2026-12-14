package hu.receptor.player.data.db

import androidx.room.Room
import androidx.room.testing.MigrationTestHelper
import androidx.sqlite.db.framework.FrameworkSQLiteOpenHelperFactory
import androidx.test.core.app.ApplicationProvider
import androidx.test.platform.app.InstrumentationRegistry
import com.google.common.truth.Truth.assertThat
import hu.receptor.player.core.model.PlayLogKind
import hu.receptor.player.core.model.UploadState
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The Room store must obey exactly the accounting rules the in-memory one does. If the two
 * ever diverge, every fast test in `:feature:sync` would pass while the device miscounted —
 * so the awkward rules are asserted against real SQLite here too.
 */
@RunWith(RobolectricTestRunner::class)
class RoomPlayLogStoreTest {

    private lateinit var db: PlayerDatabase
    private lateinit var store: RoomPlayLogStore

    private val hour = 1_788_253_200_000L   // an exact UTC hour

    @Before fun setUp() {
        db = Room.inMemoryDatabaseBuilder(
            ApplicationProvider.getApplicationContext(), PlayerDatabase::class.java,
        ).allowMainThreadQueries().build()
        store = RoomPlayLogStore(db.playLog())
    }

    @After fun tearDown() = db.close()

    private suspend fun record(
        slot: Int = 0, asset: String? = "asset-0", playedMs: Long = 10_000, errors: Int = 0,
    ) = store.recordSlot(
        hourStartMs = hour, slotIndex = slot, kind = PlayLogKind.DIRECT,
        campaignId = "booking-$slot", mediaAssetId = asset, playedMs = playedMs,
        errorCount = errors, atMs = 1_000,
    )

    @Test fun `totals are restated from tallies rather than incremented`() = runTest {
        repeat(60) { record() }

        val row = store.entry(hour, 0)!!
        assertThat(row.playCount).isEqualTo(60)
        assertThat(row.playedMs).isEqualTo(600_000)
        // One tally, one row — the server's schema allows exactly one row per slot-hour.
        assertThat(store.tallies(hour, 0)).hasSize(1)
    }

    @Test fun `rotation names the creative with the most airtime, keeping the full total`() = runTest {
        repeat(10) { record(asset = "early") }
        repeat(30) { record(asset = "late") }

        val row = store.entry(hour, 0)!!
        assertThat(row.mediaAssetId).isEqualTo("late")
        assertThat(row.playCount).isEqualTo(40)
        assertThat(store.tallies(hour, 0)).hasSize(2)
    }

    @Test fun `a recorded slot re-enters the pending queue`() = runTest {
        record()
        store.markUploaded(listOf(store.entry(hour, 0)!!), atMs = 2_000)
        assertThat(store.entry(hour, 0)!!.uploadState).isEqualTo(UploadState.UPLOADED)

        // A late completion for the same hour makes the row unacknowledged again — safe,
        // because the endpoint upserts.
        record()
        assertThat(store.entry(hour, 0)!!.uploadState).isEqualTo(UploadState.PENDING)
    }

    @Test fun `the open hour is excluded from upload selection`() = runTest {
        record()
        assertThat(store.pendingBefore(openHourStartMs = hour, limit = 100)).isEmpty()
        assertThat(store.pendingBefore(openHourStartMs = hour + 3_600_000, limit = 100)).hasSize(1)
    }

    @Test fun `pending hours are counted distinctly`() = runTest {
        record(slot = 0); record(slot = 1)
        store.recordSlot(hour + 3_600_000, 0, PlayLogKind.DIRECT, "b", "a", 10_000, 0, 1_000)

        assertThat(store.pendingHourCount()).isEqualTo(2)
    }

    @Test fun `errors accumulate without inflating plays`() = runTest {
        record(errors = 0)
        record(errors = 1, playedMs = 4_000)

        val row = store.entry(hour, 0)!!
        assertThat(row.playCount).isEqualTo(2)
        assertThat(row.errorCount).isEqualTo(1)
        assertThat(row.playedMs).isEqualTo(14_000)
    }

    @Test fun `the table is bounded so a permanent failure cannot fill the disk`() = runTest {
        val ancient = hour - 90L * 24 * 3_600_000
        store.recordSlot(ancient, 0, PlayLogKind.DIRECT, "b", "a", 10_000, 0, 1_000)
        record()

        store.prune(uploadedBeforeMs = 0, hardCutoffMs = hour - 60L * 24 * 3_600_000)

        assertThat(store.entry(ancient, 0)).isNull()
        assertThat(store.entry(hour, 0)).isNotNull()
    }
}
