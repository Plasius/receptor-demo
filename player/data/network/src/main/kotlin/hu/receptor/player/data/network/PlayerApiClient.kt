package hu.receptor.player.data.network

import hu.receptor.player.core.model.info.InfoFeed
import hu.receptor.player.core.time.ClockSanity
import hu.receptor.player.core.time.WallClock
import hu.receptor.player.data.network.dto.ApiErrorBody
import hu.receptor.player.data.network.dto.HeartbeatRequest
import hu.receptor.player.data.network.dto.HeartbeatResponse
import hu.receptor.player.data.network.dto.PlayLogRequest
import hu.receptor.player.data.network.dto.PlayLogResponse
import hu.receptor.player.data.network.dto.PlaylistResponse
import hu.receptor.player.data.network.dto.RegisterRequest
import hu.receptor.player.data.network.dto.RegisterResponse
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import retrofit2.Response
import java.io.IOException

/**
 * Wraps [PlayerApi] so callers deal in [Result] and [PlayerApiError] rather than HTTP.
 *
 * Two responsibilities beyond plumbing:
 *  - map status codes to the closed error set, because several of them drive genuinely
 *    different behaviour (403 must not stop playout; 409/410 mean a new token is needed);
 *  - refuse to call at all while the device clock is implausible, so a dead-RTC boot does
 *    not present as a pile of auth and network errors.
 */
class PlayerApiClient(
    private val api: PlayerApi,
    private val wallClock: WallClock,
    private val json: Json,
) {

    suspend fun register(body: RegisterRequest): Result<RegisterResponse> =
        call { api.register(body) }

    suspend fun playlist(): Result<PlaylistResponse> =
        call { api.playlist(PlayerCapabilities.headerValue) }

    suspend fun info(): Result<InfoFeed> = call { api.info() }

    suspend fun heartbeat(body: HeartbeatRequest): Result<HeartbeatResponse> =
        call { api.heartbeat(body) }

    suspend fun playLog(body: PlayLogRequest): Result<PlayLogResponse> =
        call { api.playLog(body) }

    suspend fun health(): Result<Unit> = call { api.health() }

    /**
     * Uploads one JPEG against the request that asked for it.
     *
     * Deliberately outside [call]: this endpoint's statuses drive different behaviour from
     * the shared mapping, and the caller needs to tell "the operator already has it" apart
     * from "try again". Nothing is persisted on the way — a screenshot is worth less than
     * the storage a queue of them would cost, and an image of a screen from an hour ago
     * answers nobody's question.
     */
    suspend fun screenshot(requestId: String, jpeg: ByteArray): ScreenshotUpload =
        upload({ api.screenshot(requestId, jpeg.toRequestBody(JPEG, 0, jpeg.size)) }) { it?.capturedAt }

    /** Uploads the log against the request that asked for it; statuses as for [screenshot]. */
    suspend fun uploadLog(requestId: String, gzipped: ByteArray): ScreenshotUpload =
        upload({ api.log(requestId, gzipped.toRequestBody(GZIP, 0, gzipped.size)) }) { null }

    private suspend fun <T> upload(
        send: suspend () -> Response<T>,
        capturedAt: (T?) -> String?,
    ): ScreenshotUpload {
        if (!ClockSanity.isPlausible(wallClock.nowMs())) {
            return ScreenshotUpload.Retry("device clock not plausible")
        }
        return try {
            val response = send()
            if (response.isSuccessful) {
                ScreenshotUpload.Accepted(capturedAt(response.body()))
            } else {
                val raw = runCatching { response.errorBody()?.string() }.getOrNull()
                when (response.code()) {
                    401 -> ScreenshotUpload.CredentialRejected
                    409 -> ScreenshotUpload.AlreadyHandled
                    413 -> ScreenshotUpload.TooLarge
                    422 -> ScreenshotUpload.Rejected(raw)
                    else -> ScreenshotUpload.Retry("HTTP ${response.code()}")
                }
            }
        } catch (e: IOException) {
            ScreenshotUpload.Retry(e.message ?: "transport failure")
        } catch (e: Exception) {
            ScreenshotUpload.Retry(e.message ?: e.javaClass.simpleName)
        }
    }

    private companion object {
        val JPEG = "image/jpeg".toMediaType()
        val GZIP = "application/gzip".toMediaType()
    }

    private suspend fun <T> call(block: suspend () -> Response<T>): Result<T> {
        if (!ClockSanity.isPlausible(wallClock.nowMs())) {
            return Result.failure(PlayerApiError.ClockNotPlausible)
        }
        return try {
            val response = block()
            if (response.isSuccessful) {
                @Suppress("UNCHECKED_CAST")
                val body = response.body() ?: Unit as T
                Result.success(body)
            } else {
                Result.failure(mapError(response))
            }
        } catch (e: IOException) {
            Result.failure(PlayerApiError.Transport(e))
        } catch (e: Exception) {
            // Serialization failures land here — a malformed playlist is not something we
            // can play, and the last good loop keeps running.
            Result.failure(PlayerApiError.Transport(e))
        }
    }

    private fun <T> mapError(response: Response<T>): PlayerApiError {
        val raw = runCatching { response.errorBody()?.string() }.getOrNull()
        val parsed = raw?.let {
            runCatching { json.decodeFromString(ApiErrorBody.serializer(), it) }.getOrNull()
        }
        return when (response.code()) {
            401 -> PlayerApiError.Unauthorized
            403 -> PlayerApiError.DeviceInactive
            404 -> PlayerApiError.NotFound
            409 -> PlayerApiError.RegistrationTokenUsed
            410 -> PlayerApiError.RegistrationTokenExpired
            422 -> PlayerApiError.Validation(
                parsed?.issues?.takeIf { it.isNotEmpty() }
                    ?: listOfNotNull(parsed?.error ?: raw)
            )
            503 -> PlayerApiError.MediaFileMissing
            else -> PlayerApiError.Server(response.code(), raw)
        }
    }
}

/** The JSON configuration the whole client shares. */
object PlayerJson {
    fun create(): Json = Json {
        // The server may add fields; an unknown key must never take a screen down.
        ignoreUnknownKeys = true
        // Omit nulls rather than sending them. Given the play-log endpoint's full-field
        // overwrite, omission and explicit null store identically — but an explicit null
        // against a zod `.optional()` field would 422 the entire batch, so omission is
        // strictly the safer encoding. See docs/spec-notes.md §8.
        explicitNulls = false
        encodeDefaults = true
    }
}
