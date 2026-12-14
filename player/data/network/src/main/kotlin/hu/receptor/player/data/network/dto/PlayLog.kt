package hu.receptor.player.data.network.dto

import kotlinx.serialization.Serializable

@Serializable
data class PlayLogEntryDto(
    /** `yyyy-MM-dd'T'HH:mm:ss.SSS'Z'`, exactly on the hour. Any offset form 422s the batch. */
    val hourStart: String,
    val slotIndex: Int,
    /** The sold spot. The server still accepts the old name `bookingId` as an alias. */
    val campaignId: String? = null,
    /** Verbatim from the playlist. The server does not validate it. */
    val mediaAssetId: String? = null,
    /**
     * `direct` | `programmatic` | `fallback`. Never `empty` — that value 422s the whole
     * batch, which is why PlayLogKind has no EMPTY member to construct.
     */
    val kind: String,
    val externalRef: String? = null,
    val playCount: Int,
    val playedMs: Long,
    val errorCount: Int = 0,
)

@Serializable
data class PlayLogRequest(
    /**
     * 1..2000 entries. An empty array is a 422, not a no-op, so the uploader must skip
     * the call entirely when there is nothing to send. See docs/spec-notes.md §7.
     */
    val entries: List<PlayLogEntryDto>,
)

@Serializable
data class PlayLogRejectionDto(
    /** 0-based position within the submitted entries array. */
    val index: Int,
    /** future_hour | older_than_retention | not_hour_aligned | slot_index_out_of_range | invalid_timestamp */
    val reason: String,
)

@Serializable
data class PlayLogResponse(
    val created: Int = 0,
    val updated: Int = 0,
    val rejected: List<PlayLogRejectionDto> = emptyList(),
    val serverTime: String? = null,
)

@Serializable
data class ApiErrorBody(
    val error: String? = null,
    /** Flat message strings with no field paths, so issues cannot be mapped back to fields. */
    val issues: List<String> = emptyList(),
)
