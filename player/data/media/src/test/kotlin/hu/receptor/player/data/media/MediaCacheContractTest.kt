package hu.receptor.player.data.media

import com.google.common.truth.Truth.assertThat
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.model.ContentHash
import hu.receptor.player.core.model.MediaRef
import hu.receptor.player.core.model.MediaType
import hu.receptor.player.testing.FakeClock
import hu.receptor.player.testing.FakeMediaAsset
import hu.receptor.player.testing.FakeReceptorServer
import hu.receptor.player.testing.FakeSlot
import hu.receptor.player.testing.InMemoryMediaIndex
import kotlinx.coroutines.test.runTest
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * The suite that proves the single most important requirement in the app: **never
 * re-download a creative already held locally.**
 *
 * Correct behaviour costs roughly 450 MB per device per month against a 10 GB budget. A
 * client that re-fetches a 31 MB video on every 300-second poll costs about 260 GB — two
 * orders of magnitude over — and it is entirely invisible from the server, because every
 * request looks like a legitimate download.
 *
 * That invisibility is why these are tests rather than comments: the regression would not
 * surface until an invoice arrived.
 */
class MediaCacheContractTest {

    @get:Rule val temp = TemporaryFolder()

    private lateinit var server: FakeReceptorServer
    private lateinit var index: InMemoryMediaIndex
    private lateinit var files: MediaFileStore
    private lateinit var stats: MediaTransferStats
    private val clock = FakeClock()

    @Before fun setUp() {
        server = FakeReceptorServer().also {
            it.deviceSecret = "secret"
            it.start()
        }
        index = InMemoryMediaIndex()
        files = MediaFileStore(temp.newFolder("cache"))
        stats = MediaTransferStats()
    }

    @After fun tearDown() = server.shutdown()

    private fun repository(): MediaRepository = MediaRepository(
        index = index, files = files, clock = clock, stats = stats, log = PlayerLog.NoOp,
        client = OkHttpClient.Builder().addInterceptor(bearer("secret")).build(),
        baseUrl = server.baseUrl(),
    )

    private fun bearer(secret: String) = Interceptor { chain ->
        chain.proceed(chain.request().newBuilder().header("Authorization", "Bearer $secret").build())
    }

    /** Registers the asset with the server, then refers to it. */
    private fun given(asset: FakeMediaAsset): MediaRef {
        server.publish(asset)
        return ref(asset)
    }

    /** Refers to an asset WITHOUT publishing it — for the 404 path. */
    private fun ref(asset: FakeMediaAsset) = MediaRef(
        assetId = asset.assetId,
        contentHash = ContentHash.parse(asset.contentHash),
        mediaType = MediaType.VIDEO,
        mimeType = asset.mimeType,
        sizeBytes = asset.sizeBytes.toLong(),
        declaredDurationSec = asset.durationSec,
        widthPx = asset.widthPx, heightPx = asset.heightPx,
    )

    // ---- the core requirement ------------------------------------------------------

    @Test fun `an unchanged playlist over 10 polls issues zero media requests`() = runTest {
        val asset = FakeMediaAsset.small("a")
        server.slots = listOf(FakeSlot.direct(0, asset))
        val repo = repository()

        repo.ensureAvailable(listOf(given(asset)))
        assertThat(server.mediaRequestCount()).isEqualTo(1)

        repeat(10) { repo.ensureAvailable(listOf(given(asset))) }

        // The naive re-fetch loop: ~450MB/month becomes ~260GB/month.
        assertThat(server.mediaRequestCount()).isEqualTo(1)
        assertThat(stats.cacheHits).isEqualTo(10)
    }

    @Test fun `a changed playlist with unchanged content hashes issues zero requests`() = runTest {
        // THE KILLER TEST. An implementation keyed on playlistVersion rather than
        // contentHash passes the test above and fails this one. Slot durations, booking
        // ids and rotation all change playlistVersion without changing a single byte.
        val asset = FakeMediaAsset.small("a")
        val repo = repository()
        repo.ensureAvailable(listOf(given(asset)))
        assertThat(server.mediaRequestCount()).isEqualTo(1)

        // Same bytes, different asset id — as a re-uploaded identical creative would be.
        val renamed = FakeMediaAsset(assetId = "a-renamed", bytes = asset.bytes)
        repo.ensureAvailable(listOf(given(renamed)))

        assertThat(server.mediaRequestCount()).isEqualTo(1)
    }

    @Test fun `the same content in two slots downloads exactly once`() = runTest {
        val asset = FakeMediaAsset.small("shared")
        val repo = repository()

        // The house creative repeats across every unfilled slot.
        repo.ensureAvailable(listOf(given(asset), given(asset), given(asset)))

        assertThat(server.mediaRequestCount()).isEqualTo(1)
    }

    @Test fun `content cached under one asset id is not re-fetched under another`() = runTest {
        val bytes = FakeMediaAsset.content("house", 4096)
        val repo = repository()
        repo.ensureAvailable(listOf(given(FakeMediaAsset("house-v1", bytes))))
        assertThat(server.mediaRequestCount()).isEqualTo(1)

        // Keying the cache on mediaAssetId rather than contentHash fails here.
        repo.ensureAvailable(listOf(given(FakeMediaAsset("house-v2", bytes))))

        assertThat(server.mediaRequestCount()).isEqualTo(1)
    }

    @Test fun `the cache is consulted before the network, not after`() = runTest {
        // Not merely "no second download" — the decision must be local. A conditional
        // request would still cost a round trip per creative per poll.
        val asset = FakeMediaAsset.small("a")
        val repo = repository()
        repo.ensureAvailable(listOf(given(asset)))
        server.resetCounters()

        repo.ensureAvailable(listOf(given(asset)))

        assertThat(server.mediaRequestCount()).isEqualTo(0)
        assertThat(index.lookupCount).isGreaterThan(0)
    }

    // ---- the build gate -------------------------------------------------------------

    @Test fun `a simulated month with two creative changes stays far under budget`() = runTest {
        // The requirement-level gate, and a build-breaking one. Thirty days of polling at
        // the real cadence, with creatives changed twice as the operator constraint allows.
        //
        // Correct behaviour transfers ~6 creatives. The regression this catches transfers
        // one per slot per poll: 6 slots x 288 polls/day x 30 days x 31MB is about 1.5TB.
        val repo = repository()
        val loopA = (0..5).map { FakeMediaAsset.realisticVideo("month-a-$it") }
        val loopB = (0..5).map { FakeMediaAsset.realisticVideo("month-b-$it") }
        val loopC = loopB.take(5) + FakeMediaAsset.realisticVideo("month-c-5")

        val pollsPerDay = 288   // one per 300s
        repeat(30) { day ->
            val current = when {
                day < 10 -> loopA
                day < 20 -> loopB
                else -> loopC
            }
            repeat(pollsPerDay) {
                repo.ensureAvailable(current.map { asset -> given(asset) })
            }
        }

        val megabytes = stats.bytesDownloaded / 1_000_000.0
        // 6 + 6 + 1 = 13 creatives at ~31MB is ~403MB. The 600MB ceiling is the plan's
        // stated budget gate; anything near 10GB is the failure this exists to catch.
        assertThat(megabytes).isLessThan(600.0)
        assertThat(server.mediaRequestCount()).isEqualTo(13)
    }

    // ---- integrity ------------------------------------------------------------------

    @Test fun `a corrupt download is discarded and never enters the cache`() = runTest {
        val asset = FakeMediaAsset.small("a")
        val repo = repository()

        // A ref claiming a hash the bytes do not have — what a truncated or tampered
        // transfer looks like.
        val lying = ref(asset).copy(
            contentHash = ContentHash.parse("0".repeat(64))
        )
        val result = repo.ensureAvailable(listOf(lying))

        assertThat(result.allAvailable).isFalse()
        assertThat(repo.localFile(lying.contentHash)).isNull()
        assertThat(files.exists(lying.contentHash)).isFalse()
    }

    @Test fun `a partially written part file never satisfies a cache check`() = runTest {
        val asset = FakeMediaAsset.small("a")
        val hash = ContentHash.parse(asset.contentHash)
        files.partFile(hash).writeBytes(asset.bytes.copyOf(100))

        assertThat(files.exists(hash)).isFalse()
        assertThat(repository().localFile(hash)).isNull()
    }

    @Test fun `an interrupted download resumes rather than restarting`() = runTest {
        val asset = FakeMediaAsset.small("a", sizeBytes = 40_000)
        val hash = ContentHash.parse(asset.contentHash)
        server.slots = listOf(FakeSlot.direct(0, asset))

        // Half a valid prefix already on disk, as an interrupted transfer would leave.
        files.partFile(hash).writeBytes(asset.bytes.copyOf(20_000))

        val repo = repository()
        val result = repo.ensureAvailable(listOf(given(asset)))

        assertThat(result.allAvailable).isTrue()
        // Resumed: well under a second full copy.
        assertThat(stats.bytesDownloaded).isLessThan(asset.sizeBytes.toLong())
        assertThat(stats.bytesDownloaded).isEqualTo(20_000L)
    }

    @Test fun `a part file longer than the asset is discarded, not sent as a range`() = runTest {
        // The server answers 416 for any range whose end is at or past the size, and does
        // not clamp. Sending a range from a stale over-long part would be unrecoverable.
        val asset = FakeMediaAsset.small("a", sizeBytes = 1_000)
        val hash = ContentHash.parse(asset.contentHash)
        files.partFile(hash).writeBytes(ByteArray(5_000))

        val result = repository().ensureAvailable(listOf(given(asset)))

        assertThat(result.allAvailable).isTrue()
        assertThat(server.mediaRequestCount()).isEqualTo(1)
    }

    @Test fun `a missing asset is backed off, not retried in a storm`() = runTest {
        val asset = FakeMediaAsset.small("gone")
        // Not in the server's slot list, so the media endpoint answers 404.
        server.slots = emptyList()
        val repo = repository()

        repeat(5) { repo.ensureAvailable(listOf(ref(asset))) }

        assertThat(server.mediaRequestCount()).isEqualTo(1)
    }

    @Test fun `auth rejection abandons the pass instead of hammering every asset`() = runTest {
        val assets = (0..5).map { FakeMediaAsset.small("a$it") }
        server.slots = assets.mapIndexed { i, a -> FakeSlot.direct(i, a) }
        server.deviceRevoked = true

        val result = repository().ensureAvailable(assets.map { given(it) })

        assertThat(result.authRejected).isTrue()
        assertThat(server.mediaRequestCount()).isEqualTo(1)
    }

    // ---- crash recovery ---------------------------------------------------------------

    @Test fun `an orphan file is adopted by re-hashing, never deleted`() = runTest {
        // A crash between the atomic rename and the index write. Deleting the orphan would
        // mean re-downloading it — the exact failure this module exists to prevent.
        val asset = FakeMediaAsset.small("a")
        val hash = ContentHash.parse(asset.contentHash)
        files.finalFile(hash).writeBytes(asset.bytes)

        val repo = repository()
        val result = repo.reconcile()

        assertThat(result.adoptedOrphans).isEqualTo(1)
        assertThat(repo.localFile(hash)).isNotNull()

        repo.ensureAvailable(listOf(given(asset)))
        assertThat(server.mediaRequestCount()).isEqualTo(0)
    }

    @Test fun `a file whose name lies about its content is discarded`() = runTest {
        val bogus = ContentHash.parse("a".repeat(64))
        files.finalFile(bogus).writeBytes("not what the name claims".toByteArray())

        repository().reconcile()

        assertThat(files.exists(bogus)).isFalse()
    }

    @Test fun `an index row promising bytes the disk lacks is dropped`() = runTest {
        val asset = FakeMediaAsset.small("a")
        val repo = repository()
        repo.ensureAvailable(listOf(given(asset)))

        // Storage wiped underneath us, as a factory reset or a failed eMMC would.
        files.delete(ContentHash.parse(asset.contentHash))
        val result = repo.reconcile()

        assertThat(result.droppedRows).isEqualTo(1)
        assertThat(repo.localFile(ContentHash.parse(asset.contentHash))).isNull()
    }

    // ---- eviction ---------------------------------------------------------------------

    @Test fun `garbage collection never evicts anything the current loop needs`() = runTest {
        val keep = FakeMediaAsset.small("keep")
        val drop = FakeMediaAsset.small("drop")
        val repo = repository()
        repo.ensureAvailable(listOf(given(keep), given(drop)))

        clock.advance(60L * 24 * 60 * 60_000)   // two months later
        val removed = repo.collectGarbage(keep = setOf(ContentHash.parse(keep.contentHash)))

        assertThat(removed).isEqualTo(1)
        assertThat(repo.localFile(ContentHash.parse(keep.contentHash))).isNotNull()
        assertThat(repo.localFile(ContentHash.parse(drop.contentHash))).isNull()
    }

    @Test fun `recently referenced creatives survive collection`() = runTest {
        // Retention is generous on purpose: keeping too much costs storage the box has
        // plenty of, while deleting too eagerly costs a re-download.
        val asset = FakeMediaAsset.small("recent")
        val repo = repository()
        repo.ensureAvailable(listOf(given(asset)))

        clock.advance(7L * 24 * 60 * 60_000)
        assertThat(repo.collectGarbage(keep = emptySet())).isEqualTo(0)
    }
}
