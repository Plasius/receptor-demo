package hu.receptor.player.feature.sync

import com.google.common.truth.Truth.assertThat
import hu.receptor.player.core.model.PlayLogKind
import hu.receptor.player.core.model.UploadState
import hu.receptor.player.core.time.HourBoundaries
import hu.receptor.player.data.network.DeviceSecretStore
import hu.receptor.player.data.network.PlayerApiClient
import hu.receptor.player.data.network.PlayerApiFactory
import hu.receptor.player.testing.FakeClock
import hu.receptor.player.testing.FakeReceptorServer
import hu.receptor.player.testing.FakeSlot
import hu.receptor.player.testing.InMemoryPlayLogStore
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * Upload behaviour against a server that reproduces the real one's awkward edges: an empty
 * array is a 422, a bad `kind` fails the whole batch, and the upsert overwrites every field.
 */
class PlayLogUploaderTest {

    private lateinit var server: FakeReceptorServer
    private lateinit var api: PlayerApiClient
    private lateinit var uploader: PlayLogUploader
    private val store = InMemoryPlayLogStore()
    private val clock = FakeClock(wallMs = HourBoundaries.parseUtc("2026-09-01T12:00:00.000Z"))

    private val secrets = object : DeviceSecretStore {
        override fun deviceSecret() = "secret"
        override fun deviceId() = "dev-1"
        override fun store(deviceId: String, deviceSecret: String, assetId: String) = Unit
        override fun clear() = Unit
    }

    @Before fun setUp() {
        server = FakeReceptorServer().also {
            it.deviceSecret = "secret"
            it.serverTimeMs = clock.nowMs()
            it.slots = (0..5).map { i -> FakeSlot.empty(i) }
            it.start()
        }
        api = PlayerApiFactory.create(server.baseUrl(), PlayerApiFactory.okHttpClient(secrets), clock)
        uploader = PlayLogUploader({ api }, store, clock)
    }

    @After fun tearDown() = server.shutdown()

    private suspend fun record(hour: String, slot: Int, plays: Int = 1) {
        repeat(plays) {
            store.recordSlot(
                hourStartMs = HourBoundaries.parseUtc(hour), slotIndex = slot,
                kind = PlayLogKind.DIRECT, campaignId = "booking-$slot",
                mediaAssetId = "asset-$slot", playedMs = 10_000, errorCount = 0,
                atMs = clock.nowMs(),
            )
        }
    }

    @Test fun `nothing to send means no request at all`() = runTest {
        // An empty entries array is a 422 on this endpoint, so silence is the only correct
        // request. Sending one would also log an error against a perfectly healthy device.
        val result = uploader.uploadPending()

        assertThat(result.skipped).isTrue()
        assertThat(server.playLogRequests.get()).isEqualTo(0)
    }

    @Test fun `completed hours are uploaded and acknowledged`() = runTest {
        record("2026-09-01T09:00:00.000Z", 0, plays = 60)
        record("2026-09-01T09:00:00.000Z", 1, plays = 60)

        val result = uploader.uploadPending()

        assertThat(result.created).isEqualTo(2)
        assertThat(store.all().all { it.uploadState == UploadState.UPLOADED }).isTrue()
    }

    @Test fun `the hour still in progress is never uploaded`() = runTest {
        // It would only be overwritten by its own completed version later — a wasted round
        // trip per slot, and confusing created/updated counts for whoever reads them.
        record("2026-09-01T11:00:00.000Z", 0)   // complete
        record("2026-09-01T12:00:00.000Z", 0)   // the open hour

        uploader.uploadPending()

        val open = store.entry(HourBoundaries.parseUtc("2026-09-01T12:00:00.000Z"), 0)!!
        assertThat(open.uploadState).isEqualTo(UploadState.PENDING)
    }

    @Test fun `timestamps go out in the exact format the server accepts`() = runTest {
        // An offset form 422s the entire batch, and Instant.toString() drops .000.
        record("2026-09-01T09:00:00.000Z", 0)
        uploader.uploadPending()

        assertThat(server.receivedPlayLogs.single())
            .contains("\"hourStart\":\"2026-09-01T09:00:00.000Z\"")
    }

    @Test fun `kind is sent explicitly on every entry`() = runTest {
        record("2026-09-01T09:00:00.000Z", 0)
        uploader.uploadPending()
        assertThat(server.receivedPlayLogs.single()).contains("\"kind\":\"direct\"")
    }

    @Test fun `entries are complete, because the server overwrites every field`() = runTest {
        // Omitting a field nulls the stored value, so a replay must carry everything.
        record("2026-09-01T09:00:00.000Z", 0)
        uploader.uploadPending()

        val body = server.receivedPlayLogs.single()
        assertThat(body).contains("\"campaignId\":\"booking-0\"")
        assertThat(body).contains("\"mediaAssetId\":\"asset-0\"")
        assertThat(body).contains("\"playCount\":")
        assertThat(body).contains("\"playedMs\":")
        assertThat(body).contains("\"errorCount\":")
    }

    @Test fun `resubmitting an acknowledged hour does not double count`() = runTest {
        record("2026-09-01T09:00:00.000Z", 0, plays = 60)
        uploader.uploadPending()

        // A corrected figure for the same hour, as a late slot completion would produce.
        record("2026-09-01T09:00:00.000Z", 0, plays = 1)
        val second = uploader.uploadPending()

        assertThat(second.updated).isEqualTo(1)
        // One row server-side, holding the restated total rather than a sum of both sends.
        assertThat(server.playLogRows).hasSize(1)
        assertThat(server.playLogRows.values.single()["playCount"]).isEqualTo("61")
    }

    @Test fun `a two-day outage uploads the whole backlog`() = runTest {
        // 48 hours x 6 slots = 288 rows, well inside one chunk.
        val base = HourBoundaries.parseUtc("2026-08-30T12:00:00.000Z")
        for (h in 0 until 48) {
            for (slot in 0..5) {
                store.recordSlot(
                    hourStartMs = base + h * 3_600_000L, slotIndex = slot,
                    kind = PlayLogKind.DIRECT, campaignId = "b$slot", mediaAssetId = "a$slot",
                    playedMs = 10_000, errorCount = 0, atMs = clock.nowMs(),
                )
            }
        }

        val result = uploader.uploadPending()

        assertThat(result.created).isEqualTo(288)
        assertThat(store.pendingHourCount()).isEqualTo(0)
    }

    @Test fun `a failed upload marks nothing as acknowledged`() = runTest {
        record("2026-09-01T09:00:00.000Z", 0)
        server.forcedPlayLogStatus = 500

        val result = uploader.uploadPending()

        assertThat(result.failed).isTrue()
        // Still pending, so the next pass sends it again — which the upsert makes free.
        assertThat(store.all().single().uploadState).isEqualTo(UploadState.PENDING)
    }

    @Test fun `an hour beyond the server's retention is abandoned, not retried forever`() = runTest {
        record("2026-06-01T09:00:00.000Z", 0)   // three months old

        uploader.uploadPending()

        val row = store.all().single()
        assertThat(row.uploadState).isEqualTo(UploadState.REJECTED_PERMANENT)
        assertThat(row.rejectionReason).isEqualTo(PlayLogUploader.REASON_TOO_OLD)
    }

    @Test fun `an out-of-range slot is abandoned while the rest of the batch lands`() = runTest {
        // Rejections are per entry; the valid rows in the same batch are still stored.
        record("2026-09-01T09:00:00.000Z", 0)
        record("2026-09-01T09:00:00.000Z", 9)   // network only has six slots

        val result = uploader.uploadPending()

        assertThat(result.created).isEqualTo(1)
        assertThat(result.rejected).isEqualTo(1)
        assertThat(store.entry(HourBoundaries.parseUtc("2026-09-01T09:00:00.000Z"), 0)!!.uploadState)
            .isEqualTo(UploadState.UPLOADED)
        assertThat(store.entry(HourBoundaries.parseUtc("2026-09-01T09:00:00.000Z"), 9)!!.uploadState)
            .isEqualTo(UploadState.REJECTED_PERMANENT)
    }

    @Test fun `a revoked credential is reported so the unit can re-register`() = runTest {
        record("2026-09-01T09:00:00.000Z", 0)
        server.deviceRevoked = true

        val result = uploader.uploadPending()

        assertThat(result.authRejected).isTrue()
        assertThat(store.all().single().uploadState).isEqualTo(UploadState.PENDING)
    }

    @Test fun `pending hours are counted for the heartbeat`() = runTest {
        record("2026-09-01T09:00:00.000Z", 0)
        record("2026-09-01T09:00:00.000Z", 1)
        record("2026-09-01T10:00:00.000Z", 0)

        assertThat(uploader.pendingHours()).isEqualTo(2)
    }

    @Test fun `one poisoned entry does not destroy the rest of the batch`() = runTest {
        // A schema violation 422s every entry, including the good ones. Discarding the
        // batch would throw away hours of valid evidence to punish a single bad row, so the
        // uploader halves until the offender is isolated.
        for (slot in 0..5) record("2026-09-01T09:00:00.000Z", slot)
        store.recordSlot(
            hourStartMs = HourBoundaries.parseUtc("2026-09-01T10:00:00.000Z"), slotIndex = 0,
            kind = PlayLogKind.DIRECT, campaignId = "POISON", mediaAssetId = "a",
            playedMs = 10_000, errorCount = 0, atMs = clock.nowMs(),
        )
        server.playLogPoison = "POISON"

        uploader.uploadPending()

        // Every clean row landed...
        val clean = store.all().filter { it.campaignId != "POISON" }
        assertThat(clean.all { it.uploadState == UploadState.UPLOADED }).isTrue()
        assertThat(clean).hasSize(6)
        // ...and only the offender was abandoned, loudly.
        val poisoned = store.all().single { it.campaignId == "POISON" }
        assertThat(poisoned.uploadState).isEqualTo(UploadState.REJECTED_PERMANENT)
        assertThat(poisoned.rejectionReason).isEqualTo(PlayLogUploader.SCHEMA_REJECTED)
    }

    @Test fun `bisection terminates instead of retrying forever`() = runTest {
        // If every entry is rejected, the uploader must still stop — marking each permanent
        // rather than looping on a batch the server will never accept.
        for (slot in 0..5) record("2026-09-01T09:00:00.000Z", slot)
        server.playLogPoison = "hourStart"   // matches every entry

        uploader.uploadPending()

        assertThat(store.all().all { it.uploadState == UploadState.REJECTED_PERMANENT }).isTrue()
    }

    @Test fun `pruning drops acknowledged rows but keeps the buffer bounded`() = runTest {
        record("2026-07-01T09:00:00.000Z", 0)   // beyond the 60-day floor
        record("2026-09-01T09:00:00.000Z", 0)

        uploader.prune()

        assertThat(store.all().map { HourBoundaries.formatUtc(it.hourStartMs) })
            .containsExactly("2026-09-01T09:00:00.000Z")
    }
}
