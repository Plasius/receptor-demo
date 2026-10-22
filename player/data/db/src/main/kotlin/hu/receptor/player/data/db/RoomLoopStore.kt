package hu.receptor.player.data.db

import hu.receptor.player.core.model.ContentHash
import hu.receptor.player.core.model.Loop
import hu.receptor.player.core.model.LoopFingerprint
import hu.receptor.player.core.model.LoopSlot
import hu.receptor.player.core.model.MediaRef
import hu.receptor.player.core.model.MediaType
import hu.receptor.player.core.model.PlaylistVersion
import hu.receptor.player.core.model.SlotKind

/**
 * Persists the loop that is actually playing, so a restart resumes it immediately.
 *
 * This is what makes "keeps playing the last successfully downloaded loop" true rather than
 * approximately true. Without it, a unit recovers only by polling — which works when the
 * network is up, and leaves a **black screen indefinitely** when it is not. A box that
 * reboots during an outage is exactly the case the offline requirement exists for, and it
 * is also the case where nobody is watching.
 *
 * The creatives themselves are already durable in the content-addressed cache, so restoring
 * a loop costs no bandwidth.
 */
class RoomLoopStore(private val dao: LoopDao) {

    /** Records a loop whose assets are all local and verified, and makes it the active one. */
    suspend fun saveActive(loop: Loop, rawJson: String, atMs: Long) {
        dao.saveResolved(
            snapshot = LoopSnapshotEntity(
                fingerprint = loop.fingerprint.value,
                playlistVersion = loop.playlistVersion.raw,
                generatedAtIso = "",
                fetchedAtMs = atMs,
                slotCount = loop.slotCount,
                slotDurationSec = loop.slotDurationSec,
                loopDurationSec = loop.loopDurationSec,
                playsPerHourPerSlot = 0.0,
                rawJson = rawJson,
                state = LoopState.PENDING,
            ),
            slots = loop.slots.map { it.toEntity(loop.fingerprint) },
        )
        dao.promote(loop.fingerprint.value)
        // Keep one previous loop for a short while, then let it go.
        dao.purgeRetiredBefore(atMs - RETIRED_GRACE_MS)
        dao.purgeOrphanSlots()
    }

    /** The loop to resume at startup, or null if this unit has never completed a download. */
    suspend fun loadActive(): Loop? {
        val snapshot = dao.snapshotInState(LoopState.ACTIVE) ?: return null
        val slots = dao.slots(snapshot.fingerprint)
        if (slots.isEmpty()) return null
        val version = PlaylistVersion(snapshot.playlistVersion)
        val domainSlots = slots.map { it.toDomain() }
        return Loop(
            // Recomputed from what was actually restored, never the stored value: these rows
            // have no rotation lists, and claiming the original fingerprint made the next poll
            // look "unchanged", so a restarted unit played only each slot's first creative
            // until the playlist next changed. A differing fingerprint lets that poll replace it.
            fingerprint = LoopFingerprint.of(version, domainSlots),
            playlistVersion = version,
            slotCount = snapshot.slotCount,
            slotDurationSec = snapshot.slotDurationSec,
            loopDurationSec = snapshot.loopDurationSec,
            slots = domainSlots,
        )
    }

    /** The active loop's playlist JSON as received, or null if none was stored. */
    suspend fun loadActiveRawJson(): String? =
        dao.snapshotInState(LoopState.ACTIVE)?.rawJson?.takeIf { it.isNotBlank() }

    private companion object { const val RETIRED_GRACE_MS = 7L * 24 * 60 * 60_000 }
}

private fun LoopSlot.toEntity(fingerprint: LoopFingerprint) = LoopSlotEntity(
    fingerprint = fingerprint.value,
    slotIndex = slotIndex,
    startOffsetSec = startOffsetSec,
    durationSec = durationSec,
    kind = kind.name.lowercase(),
    bookingId = bookingId,
    campaignId = campaignId,
    mediaAssetId = media?.assetId,
    mediaContentHash = media?.contentHash?.hex,
    mediaMimeType = media?.mimeType,
    mediaType = media?.mediaType?.name,
    mediaSizeBytes = media?.sizeBytes,
    mediaDurationSec = media?.declaredDurationSec,
    mediaWidthPx = media?.widthPx,
    mediaHeightPx = media?.heightPx,
    fallbackAssetId = fallbackMedia?.assetId,
    fallbackContentHash = fallbackMedia?.contentHash?.hex,
    fallbackMimeType = fallbackMedia?.mimeType,
    fallbackMediaType = fallbackMedia?.mediaType?.name,
    fallbackSizeBytes = fallbackMedia?.sizeBytes,
    fallbackDurationSec = fallbackMedia?.declaredDurationSec,
    fallbackWidthPx = fallbackMedia?.widthPx,
    fallbackHeightPx = fallbackMedia?.heightPx,
)

private fun LoopSlotEntity.toDomain() = LoopSlot(
    slotIndex = slotIndex,
    startOffsetSec = startOffsetSec,
    durationSec = durationSec,
    kind = SlotKind.fromWire(kind),
    bookingId = bookingId,
    campaignId = campaignId,
    media = mediaRef(
        mediaAssetId, mediaContentHash, mediaMimeType, mediaType,
        mediaSizeBytes, mediaDurationSec, mediaWidthPx, mediaHeightPx,
    ),
    fallbackMedia = mediaRef(
        fallbackAssetId, fallbackContentHash, fallbackMimeType, fallbackMediaType,
        fallbackSizeBytes, fallbackDurationSec, fallbackWidthPx, fallbackHeightPx,
    ),
)

private fun mediaRef(
    assetId: String?, hash: String?, mime: String?, type: String?,
    size: Long?, duration: Int?, width: Int?, height: Int?,
): MediaRef? {
    if (assetId == null || hash == null) return null
    val parsed = ContentHash.parseOrNull(hash) ?: return null
    return MediaRef(
        assetId = assetId,
        contentHash = parsed,
        mediaType = type?.let { runCatching { MediaType.valueOf(it) }.getOrNull() } ?: MediaType.VIDEO,
        mimeType = mime ?: "application/octet-stream",
        sizeBytes = size ?: 0,
        declaredDurationSec = duration ?: 0,
        widthPx = width ?: 0,
        heightPx = height ?: 0,
    )
}
