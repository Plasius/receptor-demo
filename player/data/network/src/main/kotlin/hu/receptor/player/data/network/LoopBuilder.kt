package hu.receptor.player.data.network

import hu.receptor.player.core.model.ScheduledLoop
import hu.receptor.player.core.model.LoopSchedule
import hu.receptor.player.core.model.Loop
import hu.receptor.player.core.model.LoopFingerprint
import hu.receptor.player.core.model.LoopSlot
import hu.receptor.player.core.model.MediaRef
import hu.receptor.player.core.model.MediaType
import hu.receptor.player.core.model.PlaylistVersion
import hu.receptor.player.core.model.SlotKind
import hu.receptor.player.data.network.dto.MediaDto
import hu.receptor.player.data.network.dto.PlaylistResponse

/**
 * Turns a playlist response into a playable [Loop].
 *
 * Two things it deliberately does not do:
 *
 * **It does not trust `slotDurationSec * index` for offsets.** `startOffsetSec` is
 * authoritative, because loop timing must not drift and the server is the one that knows
 * the geometry. Where the two disagree, that is worth surfacing rather than papering over.
 *
 * **It does not branch on `kind` when resolving what to show.** Every slot resolves as
 * `media ?: fallbackMedia ?: Black`, which handles the reachable-but-undocumented case of a
 * `direct` slot whose booking has no creative. `kind` is carried through only so the play
 * log can classify the row.
 */
object LoopBuilder {

    /**
     * The current loop and every future one the server sent. An upcoming entry whose
     * `effectiveFrom` cannot be read is dropped (and the rest kept) rather than guessed: a loop
     * switching at the wrong moment would misattribute plays.
     */
    fun buildSchedule(response: PlaylistResponse): LoopSchedule = LoopSchedule(
        current = build(response),
        upcoming = response.upcoming.mapNotNull { u ->
            val at = runCatching { java.time.Instant.parse(u.effectiveFrom).toEpochMilli() }.getOrNull()
                ?: return@mapNotNull null
            ScheduledLoop(
                at,
                build(response.copy(playlistVersion = u.playlistVersion, loop = u.loop, slots = u.slots, upcoming = emptyList())),
            )
        }.sortedBy { it.effectiveFromMs },
    )

    fun build(response: PlaylistResponse): Loop {
        val slots = response.slots
            .sortedBy { it.slotIndex }
            .map { dto ->
                LoopSlot(
                    slotIndex = dto.slotIndex,
                    startOffsetSec = dto.startOffsetSec,
                    durationSec = dto.durationSec,
                    kind = SlotKind.fromWire(dto.kind),
                    bookingId = dto.bookingId,
                    campaignId = dto.campaignId,
                    media = dto.media?.toRef(),
                    fallbackMedia = dto.fallbackMedia?.toRef(),
                    // A single-item list is not a rotation; treating it as one would only
                    // add a branch that behaves identically.
                    mediaRotation = dto.mediaRotation
                        ?.map { it.toRef() }
                        ?.takeIf { it.size > 1 }
                        .orEmpty(),
                    mediaRotationLoops = dto.mediaRotationLoops.coerceAtLeast(1),
                )
            }

        val version = PlaylistVersion(response.playlistVersion)
        return Loop(
            // Locally computed, because the server's playlistVersion excludes
            // fallbackMedia — see docs/spec-notes.md §4.
            fingerprint = LoopFingerprint.of(version, slots),
            playlistVersion = version,
            slotCount = response.loop.slotCount,
            slotDurationSec = response.loop.slotDurationSec,
            loopDurationSec = response.loop.loopDurationSec,
            slots = slots,
        )
    }

    /**
     * Whether the loop's own geometry is self-consistent.
     *
     * Not enforced — a slightly odd loop should still play, and a black screen is worse than
     * an imperfect one — but reported, because silent geometry drift would corrupt play
     * counts in a way nobody would notice until a client disputed an invoice.
     */
    fun geometryAnomaly(loop: Loop): String? {
        // An empty loop is valid since 2026-10-16: nothing booked. Only inconsistent counts are odd.
        if (loop.slots.isEmpty()) {
            return if (loop.slotCount == 0 && loop.loopDurationSec == 0) null
            else "no slots but slotCount ${loop.slotCount}, loopDurationSec ${loop.loopDurationSec}"
        }
        if (loop.slots.size != loop.slotCount) {
            return "slotCount ${loop.slotCount} but ${loop.slots.size} slots"
        }
        val expectedEnd = loop.slots.maxOf { it.startOffsetSec + it.durationSec }
        if (expectedEnd != loop.loopDurationSec) {
            return "slots span ${expectedEnd}s but loopDurationSec is ${loop.loopDurationSec}"
        }
        var offset = 0
        for (slot in loop.slots) {
            if (slot.startOffsetSec != offset) {
                return "slot ${slot.slotIndex} starts at ${slot.startOffsetSec}s, expected ${offset}s"
            }
            offset += slot.durationSec
        }
        return null
    }

    private fun MediaDto.toRef() = MediaRef(
        assetId = id,
        contentHash = contentHash,
        mediaType = MediaType.fromWire(mediaType),
        mimeType = mimeType,
        sizeBytes = sizeBytes,
        declaredDurationSec = durationSec,
        widthPx = widthPx,
        heightPx = heightPx,
    )
}
