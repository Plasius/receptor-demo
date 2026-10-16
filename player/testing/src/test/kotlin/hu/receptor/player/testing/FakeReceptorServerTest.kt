package hu.receptor.player.testing

import com.google.common.truth.Truth.assertThat
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * The fake encodes hard-won knowledge about the real server. If it drifts from that
 * knowledge it stops being a test asset and becomes a source of false confidence, so its
 * awkward behaviours are asserted here directly.
 */
class FakeReceptorServerTest {

    private lateinit var server: FakeReceptorServer
    private val http = OkHttpClient()

    @Before fun setUp() {
        server = FakeReceptorServer()
        server.start()
    }

    @After fun tearDown() = server.shutdown()

    private fun get(path: String, secret: String? = server.deviceSecret, headers: Map<String, String> = emptyMap()) =
        http.newCall(
            Request.Builder().url(server.baseUrl() + path).apply {
                secret?.let { header("Authorization", "Bearer $it") }
                headers.forEach { (k, v) -> header(k, v) }
            }.build()
        ).execute()

    private fun post(path: String, body: String, secret: String? = server.deviceSecret) =
        http.newCall(
            Request.Builder().url(server.baseUrl() + path)
                .post(body.toRequestBody()).apply {
                    secret?.let { header("Authorization", "Bearer $it") }
                }.build()
        ).execute()

    private fun registerDevice(): String {
        post("api/player/register",
            """{"registrationToken":"${server.registrationToken}","hardware":{}}""", secret = null)
            .use { assertThat(it.code).isEqualTo(200) }
        return server.deviceSecret!!
    }

    // ---- auth ---------------------------------------------------------------------

    @Test fun `unauthenticated calls are 401`() {
        get("api/player/playlist", secret = null).use { assertThat(it.code).isEqualTo(401) }
    }

    @Test fun `deactivated device is 403, not 401`() {
        registerDevice()
        server.deviceActive = false
        get("api/player/playlist").use { assertThat(it.code).isEqualTo(403) }
    }

    @Test fun `revoked secret is 401`() {
        registerDevice()
        server.deviceRevoked = true
        get("api/player/playlist").use { assertThat(it.code).isEqualTo(401) }
    }

    @Test fun `a registration token is single use`() {
        registerDevice()
        post("api/player/register",
            """{"registrationToken":"fake-registration-token","hardware":{}}""", secret = null)
            .use { assertThat(it.code).isEqualTo(409) }
    }

    @Test fun `health needs no credential`() {
        get("api/health", secret = null).use { assertThat(it.code).isEqualTo(200) }
    }

    // ---- playlist shape -----------------------------------------------------------

    @Test fun `contentHash is bare hex while playlistVersion is prefixed`() {
        registerDevice()
        val asset = FakeMediaAsset.small("a")
        server.slots = listOf(FakeSlot.direct(0, asset))

        val body = get("api/player/playlist").use { it.body!!.string() }

        assertThat(body).contains("\"contentHash\":\"${asset.contentHash}\"")
        assertThat(asset.contentHash).matches("[0-9a-f]{64}")
        assertThat(body).contains("\"playlistVersion\":\"sha256:")
    }

    @Test fun `fallbackMedia appears on every slot, non-null only where media is null`() {
        registerDevice()
        server.fallbackMedia = FakeMediaAsset.small("house")
        server.slots = listOf(FakeSlot.direct(0, FakeMediaAsset.small("a")), FakeSlot.empty(1))

        val body = get("api/player/playlist").use { it.body!!.string() }

        // Present on both slots; null on the one that has its own creative.
        assertThat(Regex("\"fallbackMedia\":").findAll(body).count()).isEqualTo(2)
        assertThat(body).contains("\"fallbackMedia\":null")
        assertThat(body).contains("\"id\":\"house\"")
    }

    @Test fun `a direct slot can carry a null media`() {
        registerDevice()
        server.fallbackMedia = FakeMediaAsset.small("house")
        server.slots = listOf(FakeSlot.directWithoutCreative(0))

        val body = get("api/player/playlist").use { it.body!!.string() }
        assertThat(body).contains("\"kind\":\"direct\"")
        assertThat(body).contains("\"media\":null")
    }

    @Test fun `playlistVersion ignores the fallback creative`() {
        // The gap the client's LoopFingerprint exists to close. If this assertion ever
        // fails, the client has been protecting against a problem that no longer exists.
        registerDevice()
        server.slots = listOf(FakeSlot.direct(0, FakeMediaAsset.small("a")), FakeSlot.empty(1))

        server.fallbackMedia = FakeMediaAsset.small("house-1")
        val before = server.playlistVersion()
        server.fallbackMedia = FakeMediaAsset.small("house-2")

        assertThat(server.playlistVersion()).isEqualTo(before)
    }

    @Test fun `playsPerHourPerSlot can be fractional`() {
        registerDevice()
        server.slots = (0..6).map { FakeSlot.empty(it) }   // 7 x 10s = 70s
        val body = get("api/player/playlist").use { it.body!!.string() }
        assertThat(body).contains("\"playsPerHourPerSlot\":51.42857142857143")
    }

    // ---- media serving ------------------------------------------------------------

    @Test fun `ETag is the bare hex in quotes and If-None-Match is exact`() {
        registerDevice()
        val asset = FakeMediaAsset.small("a")
        server.slots = listOf(FakeSlot.direct(0, asset))

        get("api/player/media/a").use {
            assertThat(it.code).isEqualTo(200)
            assertThat(it.header("ETag")).isEqualTo("\"${asset.contentHash}\"")
            assertThat(it.header("Cache-Control")).contains("immutable")
        }
        get("api/player/media/a", headers = mapOf("If-None-Match" to "\"${asset.contentHash}\""))
            .use { assertThat(it.code).isEqualTo(304) }
        // A weak tag misses entirely and gets a full 200.
        get("api/player/media/a", headers = mapOf("If-None-Match" to "W/\"${asset.contentHash}\""))
            .use { assertThat(it.code).isEqualTo(200) }
    }

    @Test fun `an over-long Range is 416 rather than being clamped`() {
        // Most servers clamp. This one does not, which is why the downloader may only ever
        // send open-ended `bytes=N-` on resume.
        registerDevice()
        val asset = FakeMediaAsset.small("a", sizeBytes = 500)
        server.slots = listOf(FakeSlot.direct(0, asset))

        get("api/player/media/a", headers = mapOf("Range" to "bytes=0-999999"))
            .use { assertThat(it.code).isEqualTo(416) }
        get("api/player/media/a", headers = mapOf("Range" to "bytes=100-"))
            .use {
                assertThat(it.code).isEqualTo(206)
                assertThat(it.header("Content-Range")).isEqualTo("bytes 100-499/500")
            }
        get("api/player/media/a", headers = mapOf("Range" to "bytes=0-99,200-299"))
            .use { assertThat(it.code).isEqualTo(416) }
    }

    @Test fun `media requests are counted per content hash`() {
        registerDevice()
        val asset = FakeMediaAsset.small("a")
        server.slots = listOf(FakeSlot.direct(0, asset))

        get("api/player/media/a").use { it.body!!.bytes() }
        get("api/player/media/a").use { it.body!!.bytes() }

        assertThat(server.mediaRequestCount(asset.contentHash)).isEqualTo(2)
        assertThat(server.mediaBytesServed.get()).isEqualTo(asset.sizeBytes.toLong() * 2)
    }

    // ---- heartbeat ----------------------------------------------------------------

    @Test fun `malformed heartbeat JSON still returns 200`() {
        // The reason a client-side body bug is invisible from the device.
        registerDevice()
        post("api/player/heartbeat", "this is not json").use {
            assertThat(it.code).isEqualTo(200)
        }
    }

    @Test fun `omitting lastPlaybackError clears the stored value`() {
        registerDevice()
        post("api/player/heartbeat", """{"sentAt":"2026-09-01T10:00:00.000Z","lastPlaybackError":"decoder died"}""").close()
        assertThat(server.storedPlaybackError).isEqualTo("decoder died")

        post("api/player/heartbeat", """{"sentAt":"2026-09-01T10:00:00.000Z"}""").close()
        assertThat(server.storedPlaybackError).isNull()
    }

    @Test fun `clock offset is server minus device`() {
        registerDevice()
        server.serverTimeMs = java.time.Instant.parse("2026-09-01T10:00:30.000Z").toEpochMilli()
        val body = post("api/player/heartbeat", """{"sentAt":"2026-09-01T10:00:00.000Z"}""")
            .use { it.body!!.string() }
        assertThat(body).contains("\"clockOffsetSec\":30")
    }

    // ---- play log -----------------------------------------------------------------

    private fun entry(hour: String, slot: Int, kind: String = "direct", extra: String = "") =
        """{"hourStart":"$hour","slotIndex":$slot,"kind":"$kind","playCount":60,"playedMs":600000$extra}"""

    @Test fun `an empty entries array is a 422, not a no-op`() {
        registerDevice()
        post("api/player/playlog", """{"entries":[]}""").use {
            assertThat(it.code).isEqualTo(422)
        }
    }

    @Test fun `kind empty fails the entire batch`() {
        registerDevice()
        server.slots = listOf(FakeSlot.empty(0), FakeSlot.empty(1))
        val body = """{"entries":[${entry("2026-09-01T09:00:00.000Z", 0)},${entry("2026-09-01T09:00:00.000Z", 1, kind = "empty")}]}"""

        post("api/player/playlog", body).use { assertThat(it.code).isEqualTo(422) }
        // Nothing was stored — not even the valid first entry.
        assertThat(server.playLogRows).isEmpty()
    }

    @Test fun `a non-Z timestamp fails the entire batch`() {
        registerDevice()
        server.slots = listOf(FakeSlot.empty(0))
        post("api/player/playlog", """{"entries":[${entry("2026-09-01T11:00:00.000+02:00", 0)}]}""")
            .use { assertThat(it.code).isEqualTo(422) }
    }

    @Test fun `resubmitting an hour updates rather than duplicating`() {
        registerDevice()
        server.slots = listOf(FakeSlot.empty(0))
        val e = """{"entries":[${entry("2026-09-01T09:00:00.000Z", 0, extra = ""","bookingId":"bk-1"""")}]}"""

        post("api/player/playlog", e).use { assertThat(it.body!!.string()).contains("\"created\":1") }
        post("api/player/playlog", e).use { assertThat(it.body!!.string()).contains("\"updated\":1") }
        assertThat(server.playLogRows).hasSize(1)
    }

    @Test fun `a replay omitting a field nulls the stored value`() {
        // Why the uploader must always replay complete entries.
        registerDevice()
        server.slots = listOf(FakeSlot.empty(0))
        post("api/player/playlog",
            """{"entries":[${entry("2026-09-01T09:00:00.000Z", 0, extra = ""","bookingId":"bk-1"""")}]}""").close()
        assertThat(server.playLogRows.values.first()["campaignId"]).isEqualTo("bk-1")

        post("api/player/playlog", """{"entries":[${entry("2026-09-01T09:00:00.000Z", 0)}]}""").close()
        assertThat(server.playLogRows.values.first()["campaignId"]).isNull()
    }

    @Test fun `per-entry rejections do not stop the valid entries`() {
        registerDevice()
        server.slots = listOf(FakeSlot.empty(0))
        server.serverTimeMs = java.time.Instant.parse("2026-09-01T12:00:00Z").toEpochMilli()

        val body = """{"entries":[
            ${entry("2026-09-01T09:00:00.000Z", 0)},
            ${entry("2026-09-01T09:30:00.000Z", 0)},
            ${entry("2026-09-05T09:00:00.000Z", 0)},
            ${entry("2026-09-01T09:00:00.000Z", 9)}
        ]}""".trimIndent()

        val response = post("api/player/playlog", body).use { it.body!!.string() }
        assertThat(response).contains("\"created\":1")
        assertThat(response).contains("not_hour_aligned")
        assertThat(response).contains("future_hour")
        assertThat(response).contains("slot_index_out_of_range")
    }
}
