package hu.receptor.player.data.network.internal

import hu.receptor.player.data.network.DeviceSecretStore
import okhttp3.Interceptor
import okhttp3.Response

/**
 * Adds `Authorization: Bearer <deviceSecret>` to every call that has a secret to offer.
 *
 * Registration deliberately goes out unauthenticated — the token is the credential — and
 * simply has no secret to attach at that point, so no special-casing is needed here.
 */
internal class AuthInterceptor(
    private val secrets: DeviceSecretStore,
) : Interceptor {

    override fun intercept(chain: Interceptor.Chain): Response {
        val secret = secrets.deviceSecret()
            ?: return chain.proceed(chain.request())

        val authorized = chain.request().newBuilder()
            .header("Authorization", "Bearer $secret")
            .build()
        return chain.proceed(authorized)
    }
}
