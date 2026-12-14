package hu.receptor.player.data.db

import hu.receptor.player.core.model.PlayLogEntry
import hu.receptor.player.core.model.PlayLogKind
import hu.receptor.player.core.model.PlayLogStore
import hu.receptor.player.core.model.PlayLogTally
import hu.receptor.player.core.model.UploadState

/**
 * Room-backed proof-of-play storage.
 *
 * The one rule that matters here is that [recordSlot] writes **absolute totals**. Each
 * completed slot updates its per-creative tally and then recomputes the hour's row as the
 * sum over all tallies for that slot-hour.
 *
 * Incrementing would be simpler and wrong. A retried or duplicated write would double-count,
 * and a lost write would under-count permanently. Restating the total from the tallies makes
 * both self-correcting: whatever happened, the next completed slot in the same hour writes
 * the truth again.
 */
class RoomPlayLogStore(private val dao: PlayLogDao) : PlayLogStore {

    override suspend fun recordSlot(
        hourStartMs: Long,
        slotIndex: Int,
        kind: PlayLogKind,
        campaignId: String?,
        mediaAssetId: String?,
        playedMs: Long,
        errorCount: Int,
        atMs: Long,
    ) {
        val assetKey = mediaAssetId ?: NO_ASSET
        val existing = dao.tallies(hourStartMs, slotIndex)
        val current = existing.firstOrNull { it.mediaAssetId == assetKey }

        dao.upsertTally(
            PlayLogTallyEntity(
                hourStartMs = hourStartMs,
                slotIndex = slotIndex,
                mediaAssetId = assetKey,
                playCount = (current?.playCount ?: 0) + 1,
                playedMs = (current?.playedMs ?: 0) + playedMs,
            )
        )

        val tallies = dao.tallies(hourStartMs, slotIndex)
        val previous = dao.entry(hourStartMs, slotIndex)

        // The row names the creative that held the majority of the hour's airtime, because
        // the server's schema allows exactly one per row while rotation can put several
        // through a slot.
        val dominant = tallies.maxByOrNull { it.playedMs }

        dao.upsertEntry(
            PlayLogEntity(
                hourStartMs = hourStartMs,
                slotIndex = slotIndex,
                kind = kind.wire,
                campaignId = campaignId,
                mediaAssetId = dominant?.mediaAssetId?.takeIf { it != NO_ASSET },
                externalRef = null,
                playCount = tallies.sumOf { it.playCount },
                playedMs = tallies.sumOf { it.playedMs },
                errorCount = (previous?.errorCount ?: 0) + errorCount,
                // Any change makes the row unacknowledged again: the server upserts, so
                // resending a corrected figure simply overwrites the stored one.
                uploadState = UploadState.PENDING.name,
                rejectionReason = null,
                uploadedAtMs = null,
                updatedAtMs = atMs,
            )
        )
    }

    override suspend fun pendingBefore(openHourStartMs: Long, limit: Int): List<PlayLogEntry> =
        dao.pendingBefore(openHourStartMs, limit).map { it.toDomain() }

    override suspend fun pendingHourCount(): Int = dao.pendingHourCount()

    override suspend fun markUploaded(rows: List<PlayLogEntry>, atMs: Long) {
        rows.forEach { dao.markUploaded(it.hourStartMs, it.slotIndex, atMs) }
    }

    override suspend fun markRejected(row: PlayLogEntry, reason: String, atMs: Long) {
        dao.markRejected(row.hourStartMs, row.slotIndex, reason, atMs)
    }

    override suspend fun prune(uploadedBeforeMs: Long, hardCutoffMs: Long) =
        dao.prune(uploadedBeforeMs, hardCutoffMs)

    override suspend fun tallies(hourStartMs: Long, slotIndex: Int): List<PlayLogTally> =
        dao.tallies(hourStartMs, slotIndex).map {
            PlayLogTally(it.hourStartMs, it.slotIndex, it.mediaAssetId, it.playCount, it.playedMs)
        }

    override suspend fun entry(hourStartMs: Long, slotIndex: Int): PlayLogEntry? =
        dao.entry(hourStartMs, slotIndex)?.toDomain()

    private companion object {
        /** Tally key for a slot reported without an asset id; never sent to the server. */
        const val NO_ASSET = ""
    }
}

private fun PlayLogEntity.toDomain() = PlayLogEntry(
    hourStartMs = hourStartMs,
    slotIndex = slotIndex,
    kind = PlayLogKind.entries.firstOrNull { it.wire == kind } ?: PlayLogKind.DIRECT,
    campaignId = campaignId,
    mediaAssetId = mediaAssetId,
    externalRef = externalRef,
    playCount = playCount,
    playedMs = playedMs,
    errorCount = errorCount,
    uploadState = runCatching { UploadState.valueOf(uploadState) }
        .getOrDefault(UploadState.PENDING),
    rejectionReason = rejectionReason,
    updatedAtMs = updatedAtMs,
)
