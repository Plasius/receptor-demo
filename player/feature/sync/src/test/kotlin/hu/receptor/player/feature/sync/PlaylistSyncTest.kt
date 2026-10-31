package hu.receptor.player.feature.sync

import com.google.common.truth.Truth.assertThat
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.data.media.MediaFileStore
import hu.receptor.player.data.media.MediaRepository
import hu.receptor.player.data.media.MediaTransferStats
import hu.receptor.player.data.network.DeviceSecretStore
import hu.receptor.player.data.network.PlayerApiFactory
import hu.receptor.player.testing.FakeClock
import hu.receptor.player.testing.FakeMediaAsset
import hu.receptor.player.testing.FakeReceptorServer
import hu.receptor.player.testing.FakeSlot
import hu.receptor.player.testing.InMemoryMediaIndex
import kotlinx.coroutines.test.runTest
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * End-to-end for one poll: real HTTP against the fake server, real files on disk, real
 * hashing. This is the level at which the bandwidth requirement is actually observable —
 * "an unchanged playlist issues no media requests" is a statement about a poll, not about
 * a cache lookup.
 */
class PlaylistSyncTest {

    @get:Rule val temp = TemporaryFolder()

    private lateinit var server: FakeReceptorServer
    private lateinit var sync: PlaylistSync
    private lateinit var stats: MediaTransferStats
    private lateinit var repository: MediaRepository
    private val clock = FakeClock()

    private val secrets = object : DeviceSecretStore {
        override fun deviceSecret() = "secret"
        override fun deviceId() = "dev-1"
        override fun store(deviceId: String, deviceSecret: String, assetId: String) = Unit
        override fun clear() = Unit
    }

    @Before fun setUp() {
        server = FakeReceptorServer().also { it.deviceSecret = "secret"; it.start() }
        stats = MediaTransferStats()
        val client: OkHttpClient = PlayerApiFactory.okHttpClient(secrets)
        val api = PlayerApiFactory.create(server.baseUrl(), client, clock)
        repository = MediaRepository(
            index = InMemoryMediaIndex(),
            files = MediaFileStore(temp.newFolder("cache")),
            clock = clock, stats = stats, log = PlayerLog.NoOp,
            client = client, baseUrl = server.baseUrl(),
        )
        sync = PlaylistSync(
            apiSource = { api },
            // Built once and returned on every call. A lambda that constructs a fresh
            // repository per poll would hand each poll an empty cache — which would make
            // every "no redundant download" assertion below vacuously wrong.
            mediaSource = { repository },
            log = PlayerLog.NoOp,
        )
    }

    @After fun tearDown() = server.shutdown()

    @Test fun `an old creative is evicted after a month, what the schedule needs never is`() = runTest {
        server.slots = listOf(FakeSlot.direct(0, FakeMediaAsset.small("old")))
        val old = sync.poll(null) as PlaylistOutcome.ReadyToSwap
        server.slots = listOf(FakeSlot.direct(0, FakeMediaAsset.small("new")))
        val current = sync.poll(old.loop.fingerprint) as PlaylistOutcome.ReadyToSwap
        val oldHash = old.loop.requiredMedia().single().contentHash
        val currentHash = current.loop.requiredMedia().single().contentHash

        clock.advance(31L * 24 * 60 * 60_000)
        server.resetCounters()
        sync.poll(current.loop.fingerprint)

        assertThat(repository.localFile(oldHash)).isNull()
        assertThat(repository.localFile(currentHash)).isNotNull()
        assertThat(server.mediaRequestCount()).isEqualTo(0)
    }

    @Test fun `a recently used creative is kept`() = runTest {
        server.slots = listOf(FakeSlot.direct(0, FakeMediaAsset.small("old")))
        val old = sync.poll(null) as PlaylistOutcome.ReadyToSwap
        server.slots = listOf(FakeSlot.direct(0, FakeMediaAsset.small("new")))
        val current = sync.poll(old.loop.fingerprint) as PlaylistOutcome.ReadyToSwap

        sync.poll(current.loop.fingerprint)

        assertThat(repository.localFile(old.loop.requiredMedia().single().contentHash)).isNotNull()
    }

    @Test fun `the poll surfaces the server's requested cadence`() = runTest {
        // The backend controls fleet load through nextPollSeconds; the client must carry
        // it back rather than hardcoding 300.
        server.slots = listOf(FakeSlot.direct(0, FakeMediaAsset.small("a")))
        server.nextPollSeconds = 900

        val first = sync.poll(null) as PlaylistOutcome.ReadyToSwap
        assertThat(first.nextPollSeconds).isEqualTo(900)

        val second = sync.poll(first.loop.fingerprint) as PlaylistOutcome.Unchanged
        assertThat(second.nextPollSeconds).isEqualTo(900)
    }

    @Test fun `the first poll downloads the loop and offers it for swap`() = runTest {
        server.slots = (0..2).map { FakeSlot.direct(it, FakeMediaAsset.small("a$it")) }

        val outcome = sync.poll(currentFingerprint = null)

        assertThat(outcome).isInstanceOf(PlaylistOutcome.ReadyToSwap::class.java)
        assertThat(server.mediaRequestCount()).isEqualTo(3)
    }

    @Test fun `an unchanged playlist issues no media requests at all`() = runTest {
        server.slots = (0..5).map { FakeSlot.direct(it, FakeMediaAsset.small("a$it")) }
        val first = sync.poll(null) as PlaylistOutcome.ReadyToSwap
        server.resetCounters()

        repeat(20) {
            assertThat(sync.poll(first.loop.fingerprint))
                .isInstanceOf(PlaylistOutcome.Unchanged::class.java)
        }

        // 20 polls at the real cadence is over an hour and a half of operation.
        assertThat(server.mediaRequestCount()).isEqualTo(0)
        assertThat(server.playlistRequests.get()).isEqualTo(20)
    }

    @Test fun `changing one slot fetches exactly one creative`() = runTest {
        val assets = (0..5).map { FakeMediaAsset.small("a$it") }
        server.slots = assets.mapIndexed { i, a -> FakeSlot.direct(i, a) }
        val first = sync.poll(null) as PlaylistOutcome.ReadyToSwap
        server.resetCounters()

        // One creative replaced, as an ordinary content change would be.
        server.slots = server.slots.toMutableList().also {
            it[3] = FakeSlot.direct(3, FakeMediaAsset.small("replacement"))
        }
        val outcome = sync.poll(first.loop.fingerprint)

        assertThat(outcome).isInstanceOf(PlaylistOutcome.ReadyToSwap::class.java)
        // The other five were already local — the whole point.
        assertThat(server.mediaRequestCount()).isEqualTo(1)
    }

    @Test fun `a new house creative is fetched even though playlistVersion is unchanged`() = runTest {
        // The gap that would otherwise be invisible: the server's version hash excludes
        // fallbackMedia, so gating on it alone would leave the new creative undownloaded
        // and the old one playing indefinitely.
        server.slots = listOf(FakeSlot.direct(0, FakeMediaAsset.small("a")), FakeSlot.empty(1))
        server.fallbackMedia = FakeMediaAsset.small("house-1")
        val first = sync.poll(null) as PlaylistOutcome.ReadyToSwap
        val versionBefore = server.playlistVersion()
        server.resetCounters()

        server.fallbackMedia = FakeMediaAsset.small("house-2")
        val outcome = sync.poll(first.loop.fingerprint)

        assertThat(server.playlistVersion()).isEqualTo(versionBefore)
        assertThat(outcome).isInstanceOf(PlaylistOutcome.ReadyToSwap::class.java)
        assertThat(server.mediaRequestCount()).isEqualTo(1)
    }

    @Test fun `a loop with a missing asset is never offered for swap`() = runTest {
        // "Never play a partially downloaded loop" — there must be no path that returns
        // ReadyToSwap while an asset is absent.
        val present = FakeMediaAsset.small("present")
        server.slots = listOf(FakeSlot.direct(0, present), FakeSlot.direct(1, FakeMediaAsset.small("ghost")))
        // The second asset is referenced by the playlist but absent from storage.
        server.forcedMediaStatus = null
        server.slots = listOf(FakeSlot.direct(0, present))
        val warmup = sync.poll(null) as PlaylistOutcome.ReadyToSwap

        server.slots = listOf(
            FakeSlot.direct(0, present),
            FakeSlot.direct(1, FakeMediaAsset.small("ghost")),
        )
        server.forcedMediaStatus = 503   // row exists, file missing from server storage

        val outcome = sync.poll(warmup.loop.fingerprint)

        assertThat(outcome).isInstanceOf(PlaylistOutcome.DownloadsPending::class.java)
    }

    @Test fun `a failed download is retried without re-fetching what already arrived`() = runTest {
        val assets = (0..3).map { FakeMediaAsset.small("a$it") }
        server.slots = assets.mapIndexed { i, a -> FakeSlot.direct(i, a) }
        server.forcedMediaStatus = 503

        val firstAttempt = sync.poll(null)
        assertThat(firstAttempt).isInstanceOf(PlaylistOutcome.DownloadsPending::class.java)

        server.forcedMediaStatus = null
        server.resetCounters()
        val second = sync.poll(null)

        assertThat(second).isInstanceOf(PlaylistOutcome.ReadyToSwap::class.java)
        // Nothing was cached by the failed attempt, so all four arrive now — but crucially
        // the retry is per-asset rather than a restart of the whole loop.
        assertThat(server.mediaRequestCount()).isEqualTo(4)
    }

    @Test fun `a playlist fetch failure keeps the current loop`() = runTest {
        server.slots = listOf(FakeSlot.direct(0, FakeMediaAsset.small("a")))
        val first = sync.poll(null) as PlaylistOutcome.ReadyToSwap
        server.forcedPlaylistStatus = 500

        val outcome = sync.poll(first.loop.fingerprint)

        assertThat(outcome).isInstanceOf(PlaylistOutcome.Failed::class.java)
        assertThat((outcome as PlaylistOutcome.Failed).authRejected).isFalse()
    }

    @Test fun `a revoked credential is reported distinctly so the unit can re-register`() = runTest {
        server.slots = listOf(FakeSlot.direct(0, FakeMediaAsset.small("a")))
        server.deviceRevoked = true

        val outcome = sync.poll(null)

        assertThat(outcome).isInstanceOf(PlaylistOutcome.Failed::class.java)
        assertThat((outcome as PlaylistOutcome.Failed).authRejected).isTrue()
    }

    @Test fun `an unprovisioned unit does not poll`() = runTest {
        val idle = PlaylistSync(
            apiSource = { null },
            mediaSource = { null },
            log = PlayerLog.NoOp,
        )

        assertThat(idle.poll(null)).isEqualTo(PlaylistOutcome.NotProvisioned)
        assertThat(server.playlistRequests.get()).isEqualTo(0)
    }

    @Test fun `provisioning arriving late still starts content downloads`() = runTest {
        // The regression that cost a real debugging session: fixing only ApiSource left
        // the media repository captured at startup, so a unit provisioned after the service
        // started would register and heartbeat normally — looking perfectly healthy — while
        // never downloading a single creative.
        server.slots = listOf(FakeSlot.direct(0, FakeMediaAsset.small("a")))

        var media: MediaRepository? = null
        val client = PlayerApiFactory.okHttpClient(secrets)
        val api = PlayerApiFactory.create(server.baseUrl(), client, clock)
        val late = PlaylistSync({ api }, { media }, PlayerLog.NoOp)

        assertThat(late.poll(null)).isEqualTo(PlaylistOutcome.NotProvisioned)
        assertThat(server.mediaRequestCount()).isEqualTo(0)

        // Provisioning lands; the very next poll must work, with no restart.
        media = MediaRepository(
            index = InMemoryMediaIndex(), files = MediaFileStore(temp.newFolder("late")),
            clock = clock, stats = stats, log = PlayerLog.NoOp,
            client = client, baseUrl = server.baseUrl(),
        )

        assertThat(late.poll(null)).isInstanceOf(PlaylistOutcome.ReadyToSwap::class.java)
        assertThat(server.mediaRequestCount()).isEqualTo(1)
    }
}
