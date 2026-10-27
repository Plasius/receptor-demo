package hu.receptor.player.data.network.dto

import hu.receptor.player.core.model.ContentHash
import kotlinx.serialization.Serializable

@Serializable
data class MediaDto(
    val id: String,
    /** Relative path, e.g. `/api/player/media/<id>`. Resolved against the server base URL. */
    val url: String,
    /**
     * Bare 64-char hex, despite what docs/player-api.md shows. [ContentHash] normalises
     * every accepted form; see docs/spec-notes.md §1.
     */
    val contentHash: ContentHash,
    val mimeType: String,
    val sizeBytes: Long,
    val mediaType: String,
    val durationSec: Int,
    val widthPx: Int,
    val heightPx: Int,
)

@Serializable
data class LoopDto(
    val slotCount: Int,
    val slotDurationSec: Int,
    val loopDurationSec: Int,
    /**
     * A raw double, not an integer: `3600 / loopDurationSec` is unrounded server-side, so
     * a 7x10s loop yields 51.42857142857143. Informational only — never validate actual
     * play counts against it. See docs/spec-notes.md §13.
     */
    val playsPerHourPerSlot: Double = 0.0,
)

@Serializable
data class SlotDto(
    val slotIndex: Int,
    val startOffsetSec: Int,
    val durationSec: Int,
    /** `direct` | `programmatic` | `empty`. */
    val kind: String,
    val bookingId: String? = null,
    val campaignId: String? = null,
    /** Null on empty and programmatic slots — and on a direct slot with no bound creative. */
    val media: MediaDto? = null,
    /**
     * Present on every slot, non-null exactly when [media] is null. Notably NOT covered by
     * `playlistVersion`, which is why the client computes its own LoopFingerprint.
     * See docs/spec-notes.md §4 and §5.
     */
    val fallbackMedia: MediaDto? = null,
    /**
     * All creatives this booking rotates through, in order.
     *
     * Optional and absent on servers that resolve rotation themselves, in which case the
     * player behaves exactly as before and shows [media]. When present, the player advances
     * one step per loop cycle — the granularity the booking UI actually promises.
     */
    val mediaRotation: List<MediaDto>? = null,
    /**
     * How many full loop cycles each rotation item holds before the player advances.
     *
     * Defaults to 1 — advance every loop — which is also what the booking UI describes as
     * "hálózati hurokként váltva a következőre".
     */
    val mediaRotationLoops: Int = 1,
)

@Serializable
data class PlaylistResponse(
    val playlistVersion: String,
    val generatedAt: String,
    val serverTime: String,
    val nextPollSeconds: Int,
    val loop: LoopDto,
    val slots: List<SlotDto>,
    /**
     * Future loops, each from its `effectiveFrom` until the next (player-api 2026-10-27).
     * Lets a unit that is offline when a campaign starts switch on time by its own clock.
     */
    val upcoming: List<UpcomingDto> = emptyList(),
)

@Serializable
data class UpcomingDto(
    /** UTC instant the loop starts, e.g. `2026-10-31T23:00:00.000Z` (1 Nov 00:00 Budapest). */
    val effectiveFrom: String,
    val playlistVersion: String,
    val loop: LoopDto,
    val slots: List<SlotDto>,
)
