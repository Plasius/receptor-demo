package hu.receptor.player.testing

import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

/**
 * An executable encoding of how the real Receptor server behaves — including every place
 * it contradicts `docs/player-api.md`.
 *
 * This exists because the interesting failures in this client are not "the call errored".
 * They are: caching under the wrong key, sending a timestamp with an offset, echoing back
 * `kind: "empty"`, or a malformed heartbeat body that the server answers 200 to so the bug
 * looks like health. None of those are visible without a server that behaves exactly like
 * the real one, and the real one has no staging instance.
 *
 * It emits handcrafted JSON rather than reusing the production DTOs on purpose: sharing a
 * serializer between the fake and the client would make a bug in that serializer invisible
 * to every test.
 *
 * Behaviours encoded here, each verified against the Receptor source — see
 * docs/spec-notes.md:
 *
 *  - `contentHash` bare hex, `playlistVersion` `sha256:`-prefixed (§1)
 *  - `ETag: "<bare hex>"`, `If-None-Match` by exact string equality (§2)
 *  - single `bytes=a-b` Range only; **416 when `end >= size`, no clamping** (§3)
 *  - `playlistVersion` excludes `fallbackMedia` (§4)
 *  - `fallbackMedia` on every slot, non-null only when `media` is null (§5)
 *  - `kind: "direct"` can arrive with `media: null` (§5)
 *  - play-log rejects `kind: "empty"` with a 422 for the WHOLE batch (§6)
 *  - play-log `entries` 1..2000; empty array is a 422 (§7)
 *  - play-log upsert overwrites every field, so an omitted field nulls it (§8)
 *  - timestamps must carry a literal `Z` (§9)
 *  - heartbeat answers **200 to malformed JSON** (§11)
 *  - omitted `lastPlaybackError` clears the stored value (§11)
 */
class FakeReceptorServer {

    private val server = MockWebServer()

    // ---- configurable state -------------------------------------------------------

    var registrationToken: String? = "fake-registration-token"
    var registrationTokenUsed: Boolean = false
    var registrationTokenExpired: Boolean = false
    var deviceSecret: String? = null
    var deviceActive: Boolean = true
    /** Set null to revoke, mirroring `Device.playerSecretHash = null`. */
    var deviceRevoked: Boolean = false

    var slotDurationSec: Int = 10
    var slots: List<FakeSlot> = emptyList()
    var fallbackMedia: FakeMediaAsset? = null
    var nextPollSeconds: Int = 300
    var nextHeartbeatSeconds: Int = 60

    /** Server clock, in epoch millis. Drives `serverTime` and `clockOffsetSec`. */
    var serverTimeMs: Long = FakeClock.DEFAULT_WALL_MS

    /** Force a status code on the next N calls to an endpoint, for failure-path tests. */
    var forcedPlaylistStatus: Int? = null
    var forcedHeartbeatStatus: Int? = null
    var forcedPlayLogStatus: Int? = null

    /**
     * 422s the whole batch whenever the body contains this marker.
     *
     * Models the server's schema layer, which rejects an entire batch for one bad entry
     * rather than the entry alone. Without a way to trigger it, the client's bisection —
     * which exists precisely so one poisoned row cannot destroy hours of valid evidence —
     * would be untested recovery code, which is worse than none.
     */
    var playLogPoison: String? = null
    var forcedMediaStatus: Int? = null
    var forcedScreenshotStatus: Int? = null
    var forcedInfoStatus: Int? = null

    /**
     * The body of `GET /api/player/info` (spec §6a). Raw JSON, like every other response
     * here, so a decoding bug in the player cannot hide behind a shared data class.
     */
    var infoFeedJson: String = """
        {"generatedAt":"2026-10-06T20:11:00.000Z","refreshAfterSec":60,
         "day":{"date":"2026-10-06","label":"2026. október 6.","weekday":"kedd","nameDays":["Brúnó","Renáta","Renátó"]},
         "weather":{"tempC":14,"feelsLikeC":13,"minC":9,"maxC":17,"description":"tiszta égbolt","icon":"01n",
                    "sunrise":"2026-10-06T05:00:00.000Z","sunset":"2026-10-06T16:30:00.000Z"},
         "airQuality":null,
         "transitAlerts":null,
         "attributions":["Közlekedési információ: BKK","Időjárás és levegő: OpenWeather"]}
    """.trimIndent()

    // ---- observable counters ------------------------------------------------------

    val playlistRequests = AtomicInteger(0)
    val heartbeatRequests = AtomicInteger(0)
    val playLogRequests = AtomicInteger(0)
    val registerRequests = AtomicInteger(0)
    val screenshotRequests = AtomicInteger(0)
    val infoRequests = AtomicInteger(0)

    /** `X-Player-Capabilities` as each playlist request carried it (null when absent). */
    val playlistCapabilities: MutableList<String?> = java.util.Collections.synchronizedList(mutableListOf())

    /**
     * The numbers the whole bandwidth requirement turns on: how many media requests were
     * issued, per content hash, and how many bytes actually crossed the wire.
     */
    val mediaRequestsByHash: MutableMap<String, Int> = ConcurrentHashMap()
    val mediaBytesServed = AtomicLong(0)

    /**
     * Every media request that arrived, including ones answered 401, 403 or 404.
     *
     * Counted separately from the per-hash map because a rejected request still consumed a
     * round trip — and "does a 404 get retried in a storm?" is a question about arrivals,
     * not successes. A miss also has no hash to key on.
     */
    private val mediaRequestsTotal = AtomicInteger(0)

    fun mediaRequestCount(): Int = mediaRequestsTotal.get()
    fun mediaRequestCount(hash: String): Int = mediaRequestsByHash[hash] ?: 0

    fun resetCounters() {
        screenshotRequests.set(0); screenshots.clear()
        playlistRequests.set(0); heartbeatRequests.set(0)
        playLogRequests.set(0); registerRequests.set(0)
        mediaRequestsByHash.clear(); mediaBytesServed.set(0); mediaRequestsTotal.set(0)
    }

    /** Bodies the client sent, so tests can assert on the exact wire format. */
    val receivedHeartbeats = mutableListOf<String>()
    val receivedPlayLogs = mutableListOf<String>()

    /** Stored play-log rows, keyed exactly as `@@unique([deviceId, slotIndex, hourStart])`. */
    val playLogRows: MutableMap<Pair<String, Int>, Map<String, String?>> = ConcurrentHashMap()

    // ---- lifecycle ----------------------------------------------------------------

    fun start() {
        server.dispatcher = dispatcher
        server.start()
    }

    fun shutdown() = server.shutdown()

    fun baseUrl(): String = server.url("/").toString()

    /**
     * Assets the server can serve but which no current slot references.
     *
     * The real server serves anything in its media library, not only what today's playlist
     * happens to use — a creative stays fetchable after a booking moves off it. Tests that
     * exercise the cache directly need that, and a fake that 404s them would be modelling
     * a restriction the server does not have.
     */
    private val library = mutableListOf<FakeMediaAsset>()

    fun publish(asset: FakeMediaAsset) {
        if (library.none { it.assetId == asset.assetId }) library += asset
    }

    private fun allMedia(): List<FakeMediaAsset> =
        (slots.mapNotNull { it.media } + listOfNotNull(fallbackMedia) + library)
            .distinctBy { it.assetId }

    // ---- dispatch -----------------------------------------------------------------

    private val dispatcher = object : Dispatcher() {
        override fun dispatch(request: RecordedRequest): MockResponse {
            val path = request.path.orEmpty().substringBefore('?')
            return when {
                path == "/api/health" -> json(200, """{"status":"ok"}""")
                path == "/api/player/register" -> register(request)
                // Counters increment before the auth check on purpose: a request answered
                // with 401 or 403 still arrived, and questions like "does a deactivated
                // device keep heartbeating?" are about arrivals, not successes.
                path == "/api/player/playlist" -> {
                    playlistRequests.incrementAndGet()
                    playlistCapabilities += request.getHeader("X-Player-Capabilities")
                    authed(request) { playlist(request) }
                }
                path == "/api/player/info" -> {
                    infoRequests.incrementAndGet()
                    authed(request) {
                        forcedInfoStatus?.let { json(it, """{"error":"forced"}""") } ?: json(200, infoFeedJson)
                    }
                }
                path == "/api/player/heartbeat" -> {
                    heartbeatRequests.incrementAndGet(); authed(request) { heartbeat(request) }
                }
                path == "/api/player/screenshot" -> {
                    screenshotRequests.incrementAndGet(); authed(request) { screenshot(request) }
                }
                path == "/api/player/log" -> authed(request) { logUpload(request) }
                path == "/api/player/playlog" -> {
                    playLogRequests.incrementAndGet(); authed(request) { playLog(request) }
                }
                path.startsWith("/api/player/media/") -> {
                    mediaRequestsTotal.incrementAndGet()
                    authed(request) { media(request, path.removePrefix("/api/player/media/")) }
                }
                else -> json(404, """{"error":"Unknown resource."}""")
            }
        }
    }

    private fun authed(request: RecordedRequest, block: () -> MockResponse): MockResponse {
        val header = request.getHeader("Authorization")
        val presented = header?.takeIf { it.startsWith("Bearer ", ignoreCase = true) }
            ?.removePrefix("Bearer ")?.removePrefix("bearer ")
        return when {
            presented == null || deviceRevoked || presented != deviceSecret ->
                json(401, """{"error":"Invalid or revoked device credential."}""")
            !deviceActive -> json(403, """{"error":"Device is deactivated."}""")
            else -> block()
        }
    }

    private fun register(request: RecordedRequest): MockResponse {
        registerRequests.incrementAndGet()
        val body = request.body.readUtf8()
        val presented = Regex("\"registrationToken\"\\s*:\\s*\"([^\"]*)\"")
            .find(body)?.groupValues?.get(1)

        // Order matters and mirrors the server: unknown, then inactive, then used,
        // then expired.
        return when {
            presented.isNullOrBlank() || presented != registrationToken ->
                json(401, """{"error":"Unknown registration token."}""")
            !deviceActive -> json(403, """{"error":"Device is deactivated."}""")
            registrationTokenUsed -> json(409, """{"error":"Registration token already used."}""")
            registrationTokenExpired -> json(410, """{"error":"Registration token expired."}""")
            else -> {
                registrationTokenUsed = true
                val secret = "fake-device-secret-${System.nanoTime()}"
                deviceSecret = secret
                json(
                    200,
                    """
                    {"deviceId":"dev-1","deviceSecret":"$secret","assetId":"VBX-NYUG-01",
                     "networkId":"net-1","networkName":"Demobox",
                     "locationName":"Alfa aluljáró","serverTime":"${iso(serverTimeMs)}"}
                    """.trimIndent()
                )
            }
        }
    }

    // ---- playlist -----------------------------------------------------------------

    /**
     * Hashes exactly what the server hashes, and no more: loop geometry plus
     * `[slotIndex, kind, bookingId, media.contentHash, durationSec]` per slot.
     *
     * `fallbackMedia` is excluded — that omission is the whole reason the client needs its
     * own LoopFingerprint, so the fake must reproduce it faithfully rather than doing the
     * obvious thing.
     */
    fun playlistVersion(): String {
        val canonical = buildString {
            append(slots.size).append('|').append(slotDurationSec).append('|')
            slots.sortedBy { it.slotIndex }.forEach { s ->
                append(s.slotIndex).append(',').append(s.kind).append(',')
                    .append(s.bookingId ?: "").append(',')
                    .append(s.media?.contentHash ?: "").append(',')
                    .append(s.durationSec).append(';')
            }
        }
        val hex = MessageDigest.getInstance("SHA-256")
            .digest(canonical.toByteArray()).joinToString("") { "%02x".format(it) }
        return "sha256:$hex"
    }

    private fun mediaJson(asset: FakeMediaAsset): String = """
        {"id":"${asset.assetId}","url":"/api/player/media/${asset.assetId}",
         "contentHash":"${asset.contentHash}","mimeType":"${asset.mimeType}",
         "sizeBytes":${asset.sizeBytes},"mediaType":"${asset.mediaType}",
         "durationSec":${asset.durationSec},"widthPx":${asset.widthPx},
         "heightPx":${asset.heightPx}}
    """.trimIndent().replace("\n", "")

    private fun playlist(request: RecordedRequest): MockResponse {
        forcedPlaylistStatus?.let { return json(it, """{"error":"forced"}""") }

        // The capability gate (spec §6a): a player that does not announce info-v1 never
        // receives an info item. Its slot becomes `empty`, so it shows the house creative —
        // which is what keeps an old build from showing black there.
        val canDrawInfo = request.getHeader("X-Player-Capabilities").orEmpty()
            .split(',').any { it.trim().equals("info-v1", ignoreCase = true) }
        val ordered = slots.sortedBy { it.slotIndex }.map { s ->
            if (!canDrawInfo && s.media?.mediaType == "info") s.copy(kind = "empty", bookingId = null, campaignId = null, media = null)
            else s
        }
        val loopDuration = ordered.sumOf { it.durationSec }
        val slotsJson = ordered.joinToString(",") { s ->
            var offset = 0
            for (o in ordered) { if (o.slotIndex == s.slotIndex) break; offset += o.durationSec }
            // fallbackMedia appears on EVERY slot, non-null exactly when media is null.
            val fb = if (s.media == null) fallbackMedia?.let { mediaJson(it) } ?: "null" else "null"
            """
            {"slotIndex":${s.slotIndex},"startOffsetSec":$offset,"durationSec":${s.durationSec},
             "kind":"${s.kind}","bookingId":${quoteOrNull(s.bookingId)},
             "campaignId":${quoteOrNull(s.campaignId)},
             "media":${s.media?.let { mediaJson(it) } ?: "null"},
             "fallbackMedia":$fb}
            """.trimIndent().replace("\n", "")
        }
        // playsPerHourPerSlot is intentionally left unrounded, as the server leaves it.
        val plays = if (loopDuration > 0) 3600.0 / loopDuration else 0.0
        return json(
            200,
            """
            {"playlistVersion":"${playlistVersion()}","generatedAt":"${iso(serverTimeMs)}",
             "serverTime":"${iso(serverTimeMs)}","nextPollSeconds":$nextPollSeconds,
             "loop":{"slotCount":${ordered.size},"slotDurationSec":$slotDurationSec,
                     "loopDurationSec":$loopDuration,"playsPerHourPerSlot":$plays},
             "slots":[$slotsJson]}
            """.trimIndent()
        )
    }


    // ---- screenshot ----------------------------------------------------------------

    /** One upload as the server saw it — raw bytes, not multipart and not base64. */
    data class ReceivedScreenshot(val requestId: String?, val bytes: Int, val contentType: String?)

    val screenshots: MutableList<ReceivedScreenshot> = java.util.Collections.synchronizedList(mutableListOf())

    private fun screenshot(request: RecordedRequest): MockResponse {
        // 409 (already fulfilled, expired, superseded) and 413 are the two the player must
        // tell apart: one means stop, the other means try once more, smaller.
        forcedScreenshotStatus?.let { return json(it, """{"error":"forced"}""") }

        val requestId = request.getHeader("X-Request-Id")
        if (requestId.isNullOrBlank()) {
            return json(422, """{"error":"Invalid request.","issues":["X-Request-Id: Required"]}""")
        }
        screenshots += ReceivedScreenshot(
            requestId = requestId,
            bytes = request.body.size.toInt(),
            contentType = request.getHeader("Content-Type"),
        )
        return json(200, """{"capturedAt":"${iso(serverTimeMs)}"}""")
    }

    // ---- log upload ---------------------------------------------------------------

    data class ReceivedLog(val requestId: String?, val body: ByteArray, val contentType: String?)

    val logs: MutableList<ReceivedLog> = java.util.Collections.synchronizedList(mutableListOf())

    /** Answered once each, in order, before uploads start succeeding. */
    val forcedLogStatuses: java.util.Queue<Int> = java.util.concurrent.ConcurrentLinkedQueue()

    private fun logUpload(request: RecordedRequest): MockResponse {
        val body = request.body.readByteArray()
        logs += ReceivedLog(request.getHeader("X-Request-Id"), body, request.getHeader("Content-Type"))
        forcedLogStatuses.poll()?.let { return json(it, """{"error":"forced"}""") }
        return json(200, "{}")
    }

    // ---- heartbeat ----------------------------------------------------------------

    /** Mirrors `Device.lastPlaybackError`, so a test can observe the clearing behaviour. */
    var storedPlaybackError: String? = null
        private set

    private fun heartbeat(request: RecordedRequest): MockResponse {
        forcedHeartbeatStatus?.let { return json(it, """{"error":"forced"}""") }

        val body = request.body.readUtf8()
        receivedHeartbeats += body

        // The server treats an unparseable body as {} and answers 200. That is why a
        // client-side body bug looks perfectly healthy from the device, and why this
        // behaviour has to be reproduced rather than tidied up.
        val parseable = body.isNotBlank() && body.trimStart().startsWith("{")

        var offsetSec: Double? = null
        if (parseable) {
            val sentAt = Regex("\"sentAt\"\\s*:\\s*\"([^\"]*)\"").find(body)?.groupValues?.get(1)
            if (sentAt != null) {
                // Any offset form is rejected outright, exactly as zod does.
                require(sentAt.endsWith("Z")) { "sentAt must be UTC with a literal Z: $sentAt" }
                offsetSec = (serverTimeMs - java.time.Instant.parse(sentAt).toEpochMilli()) / 1000.0
            }
            // Unlike every other field, omitting lastPlaybackError CLEARS it (`?? null`).
            storedPlaybackError =
                Regex("\"lastPlaybackError\"\\s*:\\s*\"([^\"]*)\"").find(body)?.groupValues?.get(1)
        }

        val drift = offsetSec != null && kotlin.math.abs(offsetSec) > 60
        return json(
            200,
            """
            {"serverTime":"${iso(serverTimeMs)}",
             "clockOffsetSec":${offsetSec?.let { kotlin.math.round(it).toInt().toString() } ?: "null"},
             "clockDriftWarning":$drift,
             "nextHeartbeatSeconds":$nextHeartbeatSeconds,
             "playlistVersion":"${playlistVersion()}",
             "commands":[]}
            """.trimIndent()
        )
    }

    // ---- play log -----------------------------------------------------------------

    private fun playLog(request: RecordedRequest): MockResponse {
        forcedPlayLogStatus?.let { return json(it, """{"error":"forced"}""") }

        val body = request.body.readUtf8()
        receivedPlayLogs += body

        playLogPoison?.let { marker ->
            if (body.contains(marker)) {
                return json(
                    422,
                    """{"error":"Invalid request body.","issues":["entries: poisoned entry"]}""",
                )
            }
        }

        val entries = Regex("\\{[^{}]*\"hourStart\"[^{}]*\\}").findAll(body).map { it.value }.toList()

        // An empty entries array is a 422, not a no-op success — so the uploader must skip
        // the call entirely when it has nothing to send.
        if (entries.isEmpty()) {
            return json(422, """{"error":"Invalid request body.","issues":["entries: Array must contain at least 1 element(s)"]}""")
        }
        if (entries.size > 2000) {
            return json(422, """{"error":"Invalid request body.","issues":["entries: Array must contain at most 2000 element(s)"]}""")
        }

        // A single bad `kind` or a non-Z timestamp fails the WHOLE batch at the schema
        // layer, before any per-entry rejection is considered.
        entries.forEach { e ->
            val kind = field(e, "kind")
            if (kind != null && kind !in setOf("direct", "programmatic", "fallback")) {
                return json(422, """{"error":"Invalid request body.","issues":["entries.kind: Invalid enum value '$kind'"]}""")
            }
            val hourStart = field(e, "hourStart")
            if (hourStart == null || !hourStart.endsWith("Z")) {
                return json(422, """{"error":"Invalid request body.","issues":["entries.hourStart: Invalid datetime"]}""")
            }
        }

        var created = 0
        var updated = 0
        val rejected = mutableListOf<String>()

        entries.forEachIndexed { index, e ->
            val hourStart = field(e, "hourStart")!!
            val slotIndex = intField(e, "slotIndex") ?: 0
            val atMs = java.time.Instant.parse(hourStart).toEpochMilli()

            val reason = when {
                atMs % 3_600_000L != 0L -> "not_hour_aligned"
                atMs > serverTimeMs + 3_600_000L -> "future_hour"
                atMs < serverTimeMs - 60L * 24 * 3_600_000L -> "older_than_retention"
                slotIndex >= slots.size -> "slot_index_out_of_range"
                else -> null
            }
            if (reason != null) {
                rejected += """{"index":$index,"reason":"$reason"}"""
                return@forEachIndexed
            }

            val key = hourStart to slotIndex
            if (playLogRows.containsKey(key)) updated++ else created++
            // Full field overwrite: a replay omitting a field NULLS it. Reproducing this
            // is what makes "always replay complete entries" a testable rule.
            playLogRows[key] = mapOf(
                "campaignId" to (field(e, "campaignId") ?: field(e, "bookingId")),
                "mediaAssetId" to field(e, "mediaAssetId"),
                "kind" to (field(e, "kind") ?: "direct"),
                "externalRef" to field(e, "externalRef"),
                "playCount" to intField(e, "playCount")?.toString(),
                "playedMs" to intField(e, "playedMs")?.toString(),
                "errorCount" to (intField(e, "errorCount")?.toString() ?: "0"),
            )
        }

        return json(
            200,
            """{"created":$created,"updated":$updated,"rejected":[${rejected.joinToString(",")}],"serverTime":"${iso(serverTimeMs)}"}"""
        )
    }

    private fun field(obj: String, name: String): String? =
        Regex("\"$name\"\\s*:\\s*\"([^\"]*)\"").find(obj)?.groupValues?.get(1)

    private fun intField(obj: String, name: String): Int? =
        Regex("\"$name\"\\s*:\\s*(-?\\d+)").find(obj)?.groupValues?.get(1)?.toInt()

    // ---- media --------------------------------------------------------------------

    private fun media(request: RecordedRequest, assetId: String): MockResponse {
        val asset = allMedia().firstOrNull { it.assetId == assetId }
            ?: return json(404, """{"error":"Unknown media asset."}""")

        mediaRequestsByHash.merge(asset.contentHash, 1, Int::plus)
        forcedMediaStatus?.let { return json(it, """{"error":"forced"}""") }

        // Strong ETag: the bare hex in quotes. Comparison is exact string equality — no
        // W/ handling, no comma lists, no `*`.
        val etag = "\"${asset.contentHash}\""
        if (request.getHeader("If-None-Match") == etag) {
            // Note: no Cache-Control on the 304, matching the server.
            return MockResponse().setResponseCode(304).setHeader("ETag", etag)
        }

        val size = asset.bytes.size
        val range = request.getHeader("Range")?.trim()
        val base = MockResponse()
            .setHeader("ETag", etag)
            .setHeader("Accept-Ranges", "bytes")
            .setHeader("Cache-Control", "private, max-age=31536000, immutable")
            .setHeader("Content-Type", asset.mimeType)

        if (range == null) {
            mediaBytesServed.addAndGet(size.toLong())
            return base.setResponseCode(200).setBody(okio.Buffer().write(asset.bytes))
        }

        // Single `bytes=a-b` only. Multi-range and anything unparseable is a 416.
        val m = Regex("^bytes=(\\d*)-(\\d*)$").find(range)
            ?: return MockResponse().setResponseCode(416)
                .setHeader("Content-Range", "bytes */$size")

        val (startRaw, endRaw) = m.destructured
        val start: Int
        val end: Int
        if (startRaw.isEmpty()) {
            if (endRaw.isEmpty()) {
                return MockResponse().setResponseCode(416).setHeader("Content-Range", "bytes */$size")
            }
            start = size - endRaw.toInt(); end = size - 1
        } else {
            start = startRaw.toInt()
            end = if (endRaw.isEmpty()) size - 1 else endRaw.toInt()
        }

        // Deliberately NOT clamped. Asking for bytes=0-999999 on a 500-byte file is a 416
        // here, where most HTTP servers would return the whole file. That is why the
        // client may only ever send open-ended `bytes=N-` when resuming.
        if (start < 0 || start > end || end >= size) {
            return MockResponse().setResponseCode(416).setHeader("Content-Range", "bytes */$size")
        }

        val slice = asset.bytes.copyOfRange(start, end + 1)
        mediaBytesServed.addAndGet(slice.size.toLong())
        return base.setResponseCode(206)
            .setHeader("Content-Range", "bytes $start-$end/$size")
            .setBody(okio.Buffer().write(slice))
    }

    private fun quoteOrNull(s: String?) = s?.let { "\"$it\"" } ?: "null"

    private fun iso(ms: Long): String = java.time.format.DateTimeFormatter
        .ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'")
        .withZone(java.time.ZoneOffset.UTC)
        .format(java.time.Instant.ofEpochMilli(ms))

    private fun json(code: Int, body: String) = MockResponse()
        .setResponseCode(code)
        .setHeader("Content-Type", "application/json")
        .setBody(body)
}
