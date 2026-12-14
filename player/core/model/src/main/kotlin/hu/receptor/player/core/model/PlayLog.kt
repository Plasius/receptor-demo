package hu.receptor.player.core.model

/**
 * One hour of one slot: the unit of proof-of-play.
 *
 * Deliberately mirrors the server's `@@unique([deviceId, slotIndex, hourStart])`. Making
 * `(hourStartMs, slotIndex)` the identity on the client too means a duplicate cannot be
 * represented locally, let alone sent — the collapse the server would perform is already
 * performed here, where we can see it.
 *
 * This is the evidence a 97% delivery guarantee and client billing are settled on, so the
 * bias throughout is toward under-reporting rather than over-reporting: a lost play is a
 * dispute, an invented one is a false invoice.
 */
data class PlayLogEntry(
    val hourStartMs: Long,
    val slotIndex: Int,
    /** In v1 always DIRECT: only a booked slot playing its own creative is reported. */
    val kind: PlayLogKind,
    /** The sold spot, as the playlist named it (`campaignId`; older servers sent `bookingId`). */
    val campaignId: String?,
    /**
     * Verbatim from the playlist. Where several creatives rotated through the slot within
     * the hour, this is the one that held the majority of the airtime — the server's schema
     * allows exactly one per row.
     */
    val mediaAssetId: String?,
    val externalRef: String?,
    val playCount: Int,
    val playedMs: Long,
    val errorCount: Int,
    val uploadState: UploadState,
    val rejectionReason: String?,
    val updatedAtMs: Long,
)

enum class UploadState {
    /** Not yet acknowledged by the server. */
    PENDING,
    /** The server returned 2xx for this exact row. */
    UPLOADED,
    /** The server rejected it for a reason retrying cannot fix. */
    REJECTED_PERMANENT,
}

/**
 * Per-creative airtime within one slot-hour.
 *
 * Needed because the server accepts a single `mediaAssetId` per row while server-side
 * rotation can put several creatives through one slot in an hour. Keeping the tallies
 * durably — rather than only in memory — is what makes a crash mid-hour cost nothing, and
 * it leaves a local audit trail when a client disputes a number.
 */
data class PlayLogTally(
    val hourStartMs: Long,
    val slotIndex: Int,
    val mediaAssetId: String,
    val playCount: Int,
    val playedMs: Long,
)

/**
 * Durable storage for proof-of-play.
 *
 * A port so the recorder and uploader — where the accounting rules live — can be tested on
 * the JVM in milliseconds, including scenarios spanning days of buffered hours.
 */
interface PlayLogStore {

    /**
     * Records airtime for one completed slot and recomputes the hour's row.
     *
     * Implementations must write **absolute totals**, never increments: a row is the sum
     * over its tallies. That makes a lost write self-healing — the next slot in the same
     * hour restates the truth — and removes an entire class of double-count bug.
     */
    suspend fun recordSlot(
        hourStartMs: Long,
        slotIndex: Int,
        kind: PlayLogKind,
        campaignId: String?,
        mediaAssetId: String?,
        playedMs: Long,
        errorCount: Int,
        atMs: Long,
    )

    /** Rows eligible for upload: complete hours only, never the one still in progress. */
    suspend fun pendingBefore(openHourStartMs: Long, limit: Int): List<PlayLogEntry>

    /** Distinct unacknowledged hours, as reported in the heartbeat. */
    suspend fun pendingHourCount(): Int

    suspend fun markUploaded(rows: List<PlayLogEntry>, atMs: Long)

    suspend fun markRejected(row: PlayLogEntry, reason: String, atMs: Long)

    /** Drops acknowledged rows after a grace period, and anything past retention. */
    suspend fun prune(uploadedBeforeMs: Long, hardCutoffMs: Long)

    suspend fun tallies(hourStartMs: Long, slotIndex: Int): List<PlayLogTally>

    suspend fun entry(hourStartMs: Long, slotIndex: Int): PlayLogEntry?
}
