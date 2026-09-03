package hu.receptor.player.data.media

import hu.receptor.player.core.model.ContentHash

/**
 * What the cache knows about one creative.
 *
 * Keyed on [contentHash], never on the media asset id and never on the URL. Two asset ids
 * sharing bytes are stored once; and if the server ever broke its own immutability promise,
 * new bytes would correctly be treated as a new object rather than silently served stale.
 *
 * [lastKnownAssetId] exists only to build the download URL. It is not an identity.
 */
data class CachedMedia(
    val contentHash: ContentHash,
    val lastKnownAssetId: String,
    val sizeBytes: Long,
    val mimeType: String,
    val state: CacheState,
    val verifiedAtMs: Long?,
    val lastReferencedAtMs: Long,
    val firstSeenAtMs: Long,
    /** Set for UNAVAILABLE, so a 404 is not retried in a storm. */
    val unavailableUntilMs: Long? = null,
)

enum class CacheState {
    /** Bytes present and hash-verified. The only state safe to play. */
    VERIFIED,

    /** Downloaded bytes did not match the expected hash. Never entered into a loop. */
    CORRUPT,

    /** The server answered 404: the asset is gone. Backed off rather than retried hard. */
    UNAVAILABLE,
}

/**
 * The cache index. A port, so the bandwidth-critical logic can be tested in milliseconds
 * against an in-memory implementation while production uses Room.
 *
 * The filesystem, not this index, is the source of truth: a file present in the media
 * directory is by construction complete and verified. The index exists for eviction
 * decisions and to avoid stat-ing the disk on every lookup.
 */
interface MediaIndex {
    /** The only cache-hit query in the codebase. */
    suspend fun findVerified(hash: ContentHash): CachedMedia?
    suspend fun find(hash: ContentHash): CachedMedia?
    suspend fun upsert(record: CachedMedia)
    suspend fun touch(hash: ContentHash, atMs: Long)
    suspend fun delete(hash: ContentHash)
    suspend fun all(): List<CachedMedia>
}
