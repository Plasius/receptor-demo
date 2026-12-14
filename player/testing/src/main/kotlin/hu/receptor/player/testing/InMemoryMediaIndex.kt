package hu.receptor.player.testing

import hu.receptor.player.core.model.ContentHash
import hu.receptor.player.data.media.CacheState
import hu.receptor.player.data.media.CachedMedia
import hu.receptor.player.data.media.MediaIndex
import java.util.concurrent.ConcurrentHashMap

/**
 * In-memory [MediaIndex], so the bandwidth-critical tests run in milliseconds.
 *
 * The Room-backed adapter is tested separately for its mapping. What matters here is cache
 * *behaviour* — how many requests were issued and how many bytes moved — and that has to be
 * cheap enough to run on every commit, including a simulated month.
 */
class InMemoryMediaIndex : MediaIndex {

    private val rows = ConcurrentHashMap<String, CachedMedia>()

    /** Counts lookups, so a test can prove the cache was consulted before the network. */
    var lookupCount: Int = 0
        private set

    override suspend fun findVerified(hash: ContentHash): CachedMedia? {
        lookupCount++
        return rows[hash.hex]?.takeIf { it.state == CacheState.VERIFIED }
    }

    override suspend fun find(hash: ContentHash): CachedMedia? = rows[hash.hex]

    override suspend fun upsert(record: CachedMedia) {
        rows[record.contentHash.hex] = record
    }

    override suspend fun touch(hash: ContentHash, atMs: Long) {
        rows[hash.hex]?.let { rows[hash.hex] = it.copy(lastReferencedAtMs = atMs) }
    }

    override suspend fun delete(hash: ContentHash) { rows.remove(hash.hex) }

    override suspend fun all(): List<CachedMedia> = rows.values.toList()
}
