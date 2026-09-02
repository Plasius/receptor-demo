package hu.receptor.player.di

import hu.receptor.player.config.PlayerConfigStore
import hu.receptor.player.core.time.WallClock
import hu.receptor.player.data.network.PlayerApiClient
import hu.receptor.player.data.network.PlayerApiFactory
import hu.receptor.player.feature.sync.ApiSource
import okhttp3.OkHttpClient
import java.util.concurrent.atomic.AtomicReference

/**
 * Builds the API client the first time a server URL exists, then caches it.
 *
 * The laziness matters: the process is woken by the device-admin broadcast before the
 * provisioning broadcast arrives, so a client built eagerly at graph creation captures a
 * null URL and the unit never syncs. On a real box the reboot at the end of `beallitas.sh`
 * would hide that, which is precisely why it is worth fixing rather than tolerating.
 *
 * The URL never changes for a provisioned unit, so caching is safe; re-provisioning is
 * refused by [PlayerConfigStore] anyway.
 */
class LazyApiSource(
    private val config: PlayerConfigStore,
    private val client: OkHttpClient,
    private val wallClock: WallClock,
) : ApiSource {

    private val cached = AtomicReference<PlayerApiClient?>(null)

    override fun current(): PlayerApiClient? =
        cached.get() ?: config.serverUrl?.let { url ->
            val built = PlayerApiFactory.create(url, client, wallClock)
            // compareAndSet, not set: two loops can race here and must agree on one client
            // so they share a connection pool rather than opening two.
            if (cached.compareAndSet(null, built)) built else cached.get()
        }
}
