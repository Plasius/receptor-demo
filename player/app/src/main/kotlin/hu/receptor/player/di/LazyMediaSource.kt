package hu.receptor.player.di

import hu.receptor.player.config.PlayerConfigStore
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.time.WallClock
import hu.receptor.player.data.media.MediaFileStore
import hu.receptor.player.data.media.MediaIndex
import hu.receptor.player.data.media.MediaRepository
import hu.receptor.player.data.media.MediaTransferStats
import hu.receptor.player.feature.sync.MediaSource
import okhttp3.OkHttpClient
import java.util.concurrent.atomic.AtomicReference

/**
 * Builds the media repository the first time a server URL exists, then caches it.
 *
 * The twin of [LazyApiSource]. Both exist because the process is woken by the device-admin
 * broadcast before the provisioning broadcast lands, so anything built from config at graph
 * creation captures a null and never recovers.
 *
 * This one was missed on the first pass, and the result was worse than the original bug:
 * the unit registered and heartbeated normally — reporting itself online and healthy —
 * while the playlist loop had never started and no content was ever downloaded.
 */
class LazyMediaSource(
    private val config: PlayerConfigStore,
    private val index: MediaIndex,
    private val files: MediaFileStore,
    private val clock: WallClock,
    private val stats: MediaTransferStats,
    private val log: PlayerLog,
    private val client: OkHttpClient,
) : MediaSource {

    private val cached = AtomicReference<MediaRepository?>(null)

    override fun current(): MediaRepository? =
        cached.get() ?: config.serverUrl?.let { url ->
            val built = MediaRepository(index, files, clock, stats, log, client, url)
            if (cached.compareAndSet(null, built)) built else cached.get()
        }
}
