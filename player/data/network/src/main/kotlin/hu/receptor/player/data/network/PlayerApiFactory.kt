package hu.receptor.player.data.network

import hu.receptor.player.core.time.WallClock
import hu.receptor.player.data.network.internal.AuthInterceptor
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import retrofit2.Retrofit
import com.jakewharton.retrofit2.converter.kotlinx.serialization.asConverterFactory
import java.util.concurrent.TimeUnit

/**
 * Builds the metadata HTTP stack.
 *
 * The OkHttpClient built here is also handed to :data:media for creative downloads, so
 * both share one connection pool — a signage box on congested 2.4 GHz should not be
 * opening two sets of connections. The timeouts are sized for that link: generous enough
 * that a slow AP is not mistaken for an outage, short enough that a black hole is noticed
 * within a poll interval.
 */
object PlayerApiFactory {

    private const val CONNECT_TIMEOUT_SEC = 15L
    private const val READ_TIMEOUT_SEC = 30L

    fun okHttpClient(secrets: DeviceSecretStore): OkHttpClient =
        OkHttpClient.Builder()
            .connectTimeout(CONNECT_TIMEOUT_SEC, TimeUnit.SECONDS)
            .readTimeout(READ_TIMEOUT_SEC, TimeUnit.SECONDS)
            .writeTimeout(READ_TIMEOUT_SEC, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .addInterceptor(AuthInterceptor(secrets))
            .build()

    fun create(
        baseUrl: String,
        client: OkHttpClient,
        wallClock: WallClock,
        json: Json = PlayerJson.create(),
    ): PlayerApiClient {
        val retrofit = Retrofit.Builder()
            .baseUrl(if (baseUrl.endsWith("/")) baseUrl else "$baseUrl/")
            .client(client)
            .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
            .build()
        return PlayerApiClient(retrofit.create(PlayerApi::class.java), wallClock, json)
    }
}
