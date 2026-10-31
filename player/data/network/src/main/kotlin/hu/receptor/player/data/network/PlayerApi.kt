package hu.receptor.player.data.network

import hu.receptor.player.core.model.info.InfoFeed
import hu.receptor.player.data.network.dto.HeartbeatRequest
import hu.receptor.player.data.network.dto.HeartbeatResponse
import hu.receptor.player.data.network.dto.PlayLogRequest
import hu.receptor.player.data.network.dto.PlayLogResponse
import hu.receptor.player.data.network.dto.PlaylistResponse
import hu.receptor.player.data.network.dto.RegisterRequest
import hu.receptor.player.data.network.dto.RegisterResponse
import hu.receptor.player.data.network.dto.ScreenshotResponse
import okhttp3.RequestBody
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.Header
import retrofit2.http.GET
import retrofit2.http.POST

/**
 * The Receptor player API — four of the five endpoints.
 *
 * **`GET /api/player/media/{id}` is deliberately absent, and must stay absent.**
 *
 * The single most expensive mistake this app can make is re-downloading a creative it
 * already holds: ~450 MB/month of correct behaviour becomes ~260 GB, invisibly, because
 * every request looks legitimate from the server's side. The defence is structural rather
 * than remembered — the only code able to construct a media-bytes request lives in
 * `:data:media` and is `internal` to that module. Adding a media method here would quietly
 * dismantle that, so an architecture test asserts it never appears.
 */
interface PlayerApi {

    /** Unauthenticated: the registration token is the credential. */
    @POST("api/player/register")
    suspend fun register(@Body body: RegisterRequest): Response<RegisterResponse>

    /** [capabilities] is [PlayerCapabilities.headerValue]; without it, no info items. */
    @GET("api/player/playlist")
    suspend fun playlist(
        @Header(PlayerCapabilities.HEADER) capabilities: String,
    ): Response<PlaylistResponse>

    /** The live data behind info screens (spec §6a). Fetched only while one is in the loop. */
    @GET("api/player/info")
    suspend fun info(): Response<InfoFeed>

    @POST("api/player/heartbeat")
    suspend fun heartbeat(@Body body: HeartbeatRequest): Response<HeartbeatResponse>

    @POST("api/player/playlog")
    suspend fun playLog(@Body body: PlayLogRequest): Response<PlayLogResponse>

    /**
     * Raw JPEG bytes, answering one screenshot command.
     *
     * No multipart and no base64: the server wants the file, and base64 would add a third
     * to every byte on a metered 2.4 GHz link. `Authorization` is added by the shared
     * client's interceptor, like every other call here.
     */
    @POST("api/player/screenshot")
    suspend fun screenshot(
        @Header("X-Request-Id") requestId: String,
        @Body body: RequestBody,
    ): Response<ScreenshotResponse>

    /** Gzipped log text, answering one `uploadLog` command. Statuses as for [screenshot]. */
    @POST("api/player/log")
    suspend fun log(
        @Header("X-Request-Id") requestId: String,
        @Body body: RequestBody,
    ): Response<Unit>

    /** Unauthenticated reachability probe that costs no credential. */
    @GET("api/health")
    suspend fun health(): Response<Unit>
}
