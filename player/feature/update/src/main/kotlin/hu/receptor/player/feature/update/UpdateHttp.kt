package hu.receptor.player.feature.update

import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

object UpdateHttp {

    /**
     * A client for the update host that can never carry the device secret.
     *
     * The app's shared client adds `Authorization: Bearer <deviceSecret>` to every request,
     * which is right for Receptor and wrong for anyone else — and the update host need not be
     * Receptor. Reusing that client would hand the unit's only credential to a file host.
     *
     * Built fresh rather than with `shared.newBuilder()`, which copies the interceptors. Only
     * the connection pool and dispatcher are shared, so there is still one set of sockets.
     */
    fun client(shared: OkHttpClient): OkHttpClient =
        OkHttpClient.Builder()
            .connectionPool(shared.connectionPool)
            .dispatcher(shared.dispatcher)
            .connectTimeout(shared.connectTimeoutMillis.toLong(), TimeUnit.MILLISECONDS)
            .readTimeout(shared.readTimeoutMillis.toLong(), TimeUnit.MILLISECONDS)
            .build()
}
