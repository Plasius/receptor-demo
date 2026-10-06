package hu.receptor.player.feature.sync

import com.google.common.truth.Truth.assertThat
import hu.receptor.player.core.common.Sleeper
import hu.receptor.player.core.model.MediaType
import hu.receptor.player.data.network.DeviceSecretStore
import hu.receptor.player.data.network.LoopBuilder
import hu.receptor.player.data.network.PlayerApiClient
import hu.receptor.player.data.network.PlayerApiFactory
import hu.receptor.player.testing.FakeClock
import hu.receptor.player.testing.FakeMediaAsset
import hu.receptor.player.testing.FakeReceptorServer
import hu.receptor.player.testing.FakeSlot
import hu.receptor.player.core.time.WallClock
import kotlinx.coroutines.Job
import kotlinx.coroutines.test.runTest
import okhttp3.OkHttpClient
import okhttp3.Request
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.time.ZoneId
import java.time.ZonedDateTime

/**
 * The info screen against the fake server over real HTTP (spec §6a): the capability that
 * turns it on, the gate that keeps old builds off black, and the feed's offline behaviour.
 */
class InfoFeedTest {

    @get:Rule val tmp = TemporaryFolder()

    private val server = FakeReceptorServer()
    private lateinit var api: PlayerApiClient
    private var online = true

    private val secrets = object : DeviceSecretStore {
        override fun deviceSecret() = "device-secret"
        override fun deviceId() = "device-1"
        override fun store(deviceId: String, deviceSecret: String, assetId: String) = Unit
        override fun clear() = Unit
    }

    private val config = """
        {"template":"budapest-info","version":1,"title":"Budapest ma",
         "panels":["day","weather","qr"],"qr":{"url":"https://example.com","label":"Hirdessen nálunk"}}
    """.trimIndent()
    private val infoAsset = FakeMediaAsset(
        assetId = "info-1", bytes = config.toByteArray(),
        mimeType = "application/vnd.receptor.info+json", mediaType = "info",
    )
    private val house = FakeMediaAsset("house", FakeMediaAsset.content("house", 1_000))

    private val apiSource = ApiSource { if (online) api else null }
    private val feedFile: File get() = File(tmp.root, "info_feed.json")

    @Before
    fun setUp() {
        server.start()
        server.deviceSecret = "device-secret"
        server.slots = listOf(FakeSlot.direct(0, infoAsset))
        server.fallbackMedia = house
        api = PlayerApiFactory.create(
            baseUrl = server.baseUrl(),
            client = PlayerApiFactory.okHttpClient(secrets),
            wallClock = FakeClock(),
        )
    }

    @After
    fun tearDown() = server.shutdown()

    private fun sync(needsFeed: Boolean = true) =
        InfoFeedSync(apiSource, FileInfoFeedStore(feedFile), needsFeed = { needsFeed })

    // ---- capability ---------------------------------------------------------------------

    @Test fun `every playlist request announces the info capability`() = runTest {
        api.playlist().getOrThrow()
        api.playlist().getOrThrow()

        assertThat(server.playlistCapabilities).hasSize(2)
        server.playlistCapabilities.forEach { header ->
            assertThat(header.orEmpty().split(",").map { it.trim() }).contains("info-v1")
        }
    }

    @Test fun `with the capability, the slot carries the info creative`() = runTest {
        val loop = LoopBuilder.build(api.playlist().getOrThrow())

        val media = loop.slots.single().media!!
        assertThat(media.mediaType).isEqualTo(MediaType.INFO)
        assertThat(media.assetId).isEqualTo("info-1")
    }

    @Test fun `without it, an old build gets the house creative instead of black`() {
        // What a build from before this feature sends: no capability header at all.
        val response = OkHttpClient().newCall(
            Request.Builder().url(server.baseUrl() + "api/player/playlist")
                .header("Authorization", "Bearer device-secret").build()
        ).execute().use { it.body!!.string() }

        assertThat(response).doesNotContain("info-1")
        assertThat(response).contains("\"kind\":\"empty\"")
        assertThat(response).contains("\"id\":\"house\"")
    }

    // ---- feed -------------------------------------------------------------------------

    @Test fun `a fresh feed is published and kept on disk`() = runTest {
        val sync = sync()

        assertThat(sync.refreshOnce()).isTrue()

        assertThat(sync.feed.value?.weather?.tempC).isEqualTo(14.0)
        assertThat(sync.feed.value?.day?.nameDays).containsExactly("Brúnó", "Renáta", "Renátó")
        assertThat(feedFile.isFile).isTrue()
    }

    @Test fun `offline, the last good feed stays on screen`() = runTest {
        val sync = sync()
        sync.refreshOnce()

        server.forcedInfoStatus = 503
        assertThat(sync.refreshOnce()).isFalse()
        online = false
        assertThat(sync.refreshOnce()).isFalse()

        assertThat(sync.feed.value?.weather?.tempC).isEqualTo(14.0)
    }

    @Test fun `after a restart offline, the feed comes back from disk`() = runTest {
        sync().refreshOnce()

        online = false
        val afterReboot = sync()
        afterReboot.refreshOnce()

        assertThat(afterReboot.feed.value?.day?.label).isEqualTo("2026. október 6.")
    }

    @Test fun `with no feed ever received there is none to show`() = runTest {
        online = false
        val sync = sync()

        sync.refreshOnce()

        // The renderer then draws the date from the local clock alone.
        assertThat(sync.feed.value).isNull()
    }

    /** Runs the sync loop until [rounds] sleeps have happened, recording each one. */
    private suspend fun kotlinx.coroutines.test.TestScope.run(
        rounds: Int, needsFeed: Boolean = true, atMs: Long = noonMs,
    ): List<Long> {
        val sleeps = mutableListOf<Long>()
        lateinit var loop: Job
        val sync = InfoFeedSync(
            apiSource, FileInfoFeedStore(feedFile), needsFeed = { needsFeed },
            wallClock = WallClock { atMs },
            sleeper = Sleeper { ms -> sleeps += ms; if (sleeps.size >= rounds) loop.cancel() },
        )
        loop = sync.start(this)
        loop.join()
        return sleeps
    }

    private val noonMs = ZonedDateTime.of(2026, 10, 6, 12, 0, 0, 0, ZoneId.of("Europe/Budapest")).toInstant().toEpochMilli()
    private val twoAmMs = ZonedDateTime.of(2026, 10, 7, 2, 0, 0, 0, ZoneId.of("Europe/Budapest")).toInstant().toEpochMilli()

    @Test fun `a unit with no info slot never asks for the feed`() = runTest {
        run(rounds = 3, needsFeed = false)

        assertThat(server.infoRequests.get()).isEqualTo(0)
    }

    @Test fun `the feed is fetched every 15 minutes, though the server suggests 60 seconds`() = runTest {
        val sleeps = run(rounds = 2)

        assertThat(server.infoRequests.get()).isEqualTo(2)
        assertThat(sleeps).containsExactly(15 * 60_000L, 15 * 60_000L)
    }

    @Test fun `nothing is fetched between 1 am and 4 30 am`() = runTest {
        val sleeps = run(rounds = 1, atMs = twoAmMs)

        assertThat(server.infoRequests.get()).isEqualTo(0)
        assertThat(sleeps.single()).isEqualTo(150 * 60_000L)   // until 04:30
    }
}
