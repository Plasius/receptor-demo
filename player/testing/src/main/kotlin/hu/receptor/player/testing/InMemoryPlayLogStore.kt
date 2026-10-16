package hu.receptor.player.testing

import hu.receptor.player.core.model.PlayLogEntry
import hu.receptor.player.core.model.PlayLogKind
import hu.receptor.player.core.model.PlayLogStore
import hu.receptor.player.core.model.PlayLogTally
import hu.receptor.player.core.model.UploadState

/**
 * In-memory [PlayLogStore] that reproduces the absolute-totals rule.
 *
 * Deliberately mirrors the Room implementation's semantics rather than taking shortcuts: if
 * this incremented where production restates, every accounting test would pass here and fail
 * on a device. The Room version is verified separately for the same behaviour.
 */
class InMemoryPlayLogStore : PlayLogStore {

    private val entries = linkedMapOf<Pair<Long, Int>, PlayLogEntry>()
    private val tallies = linkedMapOf<Triple<Long, Int, String>, PlayLogTally>()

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
        val assetKey = mediaAssetId ?: ""
        val tallyKey = Triple(hourStartMs, slotIndex, assetKey)
        val current = tallies[tallyKey]
        tallies[tallyKey] = PlayLogTally(
            hourStartMs, slotIndex, assetKey,
            (current?.playCount ?: 0) + 1,
            (current?.playedMs ?: 0) + playedMs,
        )

        val forSlot = tallies.values.filter {
            it.hourStartMs == hourStartMs && it.slotIndex == slotIndex
        }
        val previous = entries[hourStartMs to slotIndex]
        val dominant = forSlot.maxByOrNull { it.playedMs }

        entries[hourStartMs to slotIndex] = PlayLogEntry(
            hourStartMs = hourStartMs,
            slotIndex = slotIndex,
            kind = kind,
            campaignId = campaignId,
            mediaAssetId = dominant?.mediaAssetId?.takeIf { it.isNotEmpty() },
            externalRef = null,
            // Absolute totals, restated from the tallies — never incremented.
            playCount = forSlot.sumOf { it.playCount },
            playedMs = forSlot.sumOf { it.playedMs },
            errorCount = (previous?.errorCount ?: 0) + errorCount,
            uploadState = UploadState.PENDING,
            rejectionReason = null,
            updatedAtMs = atMs,
        )
    }

    override suspend fun pendingBefore(openHourStartMs: Long, limit: Int): List<PlayLogEntry> =
        entries.values
            .filter { it.uploadState == UploadState.PENDING && it.hourStartMs < openHourStartMs }
            .sortedWith(compareBy({ it.hourStartMs }, { it.slotIndex }))
            .take(limit)

    override suspend fun pendingHourCount(): Int =
        entries.values.filter { it.uploadState == UploadState.PENDING }
            .map { it.hourStartMs }.distinct().size

    override suspend fun markUploaded(rows: List<PlayLogEntry>, atMs: Long) {
        rows.forEach { row ->
            val key = row.hourStartMs to row.slotIndex
            entries[key]?.let { entries[key] = it.copy(uploadState = UploadState.UPLOADED) }
        }
    }

    override suspend fun markRejected(row: PlayLogEntry, reason: String, atMs: Long) {
        val key = row.hourStartMs to row.slotIndex
        entries[key]?.let {
            entries[key] = it.copy(
                uploadState = UploadState.REJECTED_PERMANENT, rejectionReason = reason,
            )
        }
    }

    override suspend fun prune(uploadedBeforeMs: Long, hardCutoffMs: Long) {
        entries.entries.removeAll { it.value.hourStartMs < hardCutoffMs }
        tallies.entries.removeAll { it.value.hourStartMs < hardCutoffMs }
    }

    override suspend fun tallies(hourStartMs: Long, slotIndex: Int): List<PlayLogTally> =
        tallies.values.filter { it.hourStartMs == hourStartMs && it.slotIndex == slotIndex }

    override suspend fun entry(hourStartMs: Long, slotIndex: Int): PlayLogEntry? =
        entries[hourStartMs to slotIndex]

    /** Test helper: everything currently stored, in insertion order. */
    fun all(): List<PlayLogEntry> = entries.values.toList()
}
