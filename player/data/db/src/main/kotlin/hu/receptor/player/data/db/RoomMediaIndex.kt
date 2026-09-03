package hu.receptor.player.data.db

import hu.receptor.player.core.model.ContentHash
import hu.receptor.player.data.media.CacheState
import hu.receptor.player.data.media.CachedMedia
import hu.receptor.player.data.media.MediaIndex

/**
 * Room-backed [MediaIndex].
 *
 * Only an adapter: the port and all the bandwidth-critical logic live in `:data:media`,
 * which is pure JVM so its tests run in milliseconds. This class exists to map rows, and is
 * tested for exactly that.
 */
class RoomMediaIndex(private val dao: CachedMediaDao) : MediaIndex {

    override suspend fun findVerified(hash: ContentHash): CachedMedia? =
        dao.findVerified(hash.hex)?.toDomain()

    override suspend fun find(hash: ContentHash): CachedMedia? =
        dao.find(hash.hex)?.toDomain()

    override suspend fun upsert(record: CachedMedia) = dao.upsert(record.toEntity())

    override suspend fun touch(hash: ContentHash, atMs: Long) = dao.touch(hash.hex, atMs)

    override suspend fun delete(hash: ContentHash) = dao.delete(hash.hex)

    override suspend fun all(): List<CachedMedia> = dao.all().map { it.toDomain() }
}

private fun CachedMediaEntity.toDomain() = CachedMedia(
    // parse() rather than a raw wrap: a row whose hash is malformed is corrupt data, and
    // failing loudly beats handing the player a key that can never match.
    contentHash = ContentHash.parse(contentHash),
    lastKnownAssetId = lastKnownAssetId,
    sizeBytes = sizeBytes,
    mimeType = mimeType,
    state = runCatching { CacheState.valueOf(state) }.getOrDefault(CacheState.CORRUPT),
    verifiedAtMs = verifiedAtMs,
    lastReferencedAtMs = lastReferencedAtMs,
    firstSeenAtMs = firstSeenAtMs,
    unavailableUntilMs = unavailableUntilMs,
)

private fun CachedMedia.toEntity() = CachedMediaEntity(
    contentHash = contentHash.hex,
    lastKnownAssetId = lastKnownAssetId,
    sizeBytes = sizeBytes,
    mimeType = mimeType,
    state = state.name,
    verifiedAtMs = verifiedAtMs,
    lastReferencedAtMs = lastReferencedAtMs,
    firstSeenAtMs = firstSeenAtMs,
    unavailableUntilMs = unavailableUntilMs,
)
