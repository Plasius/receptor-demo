package hu.receptor.player.data.db

import androidx.room.ColumnInfo
import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

/**
 * The cache index.
 *
 * Primary key is the content hash, which is the whole point: the cache cannot be keyed on
 * anything but content, so two asset ids sharing bytes are one row, and "do I have this?"
 * is a lookup on identity rather than on a name that could change.
 */
@Entity(
    tableName = "cached_media",
    indices = [Index("state"), Index("lastReferencedAtMs")],
)
data class CachedMediaEntity(
    @PrimaryKey val contentHash: String,
    /** Only used to build a download URL. Never an identity. */
    val lastKnownAssetId: String,
    val sizeBytes: Long,
    val mimeType: String,
    val state: String,
    val verifiedAtMs: Long?,
    val lastReferencedAtMs: Long,
    val firstSeenAtMs: Long,
    val unavailableUntilMs: Long?,
)

/**
 * A loop the device has resolved, with the raw response kept alongside it.
 *
 * Keyed on the locally computed [fingerprint] rather than the server's `playlistVersion`,
 * because that version excludes `fallbackMedia` — two genuinely different loops can share
 * one. Storing by fingerprint means the table cannot represent that collision.
 *
 * `rawJson` is three kilobytes and worth every byte during a field incident: it is the only
 * way to see what the server actually said, weeks later, on a box nobody can reach.
 */
@Entity(tableName = "loop_snapshot")
data class LoopSnapshotEntity(
    @PrimaryKey val fingerprint: String,
    val playlistVersion: String,
    val generatedAtIso: String,
    val fetchedAtMs: Long,
    val slotCount: Int,
    val slotDurationSec: Int,
    val loopDurationSec: Int,
    val playsPerHourPerSlot: Double,
    val rawJson: String,
    val state: String,
)

@Entity(tableName = "loop_slot", primaryKeys = ["fingerprint", "slotIndex"])
data class LoopSlotEntity(
    val fingerprint: String,
    val slotIndex: Int,
    val startOffsetSec: Int,
    val durationSec: Int,
    /** As received: direct | programmatic | empty. Used for play-log classification only. */
    val kind: String,
    val bookingId: String?,
    val campaignId: String?,
    /** Verbatim from the playlist — this is exactly what the play log must report back. */
    val mediaAssetId: String?,
    val mediaContentHash: String?,
    val mediaMimeType: String?,
    val mediaType: String?,
    val mediaSizeBytes: Long?,
    val mediaDurationSec: Int?,
    val mediaWidthPx: Int?,
    val mediaHeightPx: Int?,
    val fallbackAssetId: String?,
    val fallbackContentHash: String?,
    val fallbackMimeType: String?,
    val fallbackMediaType: String?,
    val fallbackSizeBytes: Long?,
    val fallbackDurationSec: Int?,
    val fallbackWidthPx: Int?,
    val fallbackHeightPx: Int?,
)

/** The lifecycle of a loop snapshot. */
object LoopState {
    /** Downloaded and verified; this is what plays. */
    const val ACTIVE = "ACTIVE"
    /** Resolved, but not all assets are local yet. Must never reach the screen. */
    const val PENDING = "PENDING"
    /** Superseded. Kept briefly so a rollback has something to roll back to. */
    const val RETIRED = "RETIRED"
}

/**
 * One hour of one slot. Primary key mirrors the server's unique constraint exactly, so a
 * duplicate cannot be represented locally — the collapse the server would perform happens
 * here, where it is visible.
 */
@Entity(
    tableName = "play_log",
    primaryKeys = ["hourStartMs", "slotIndex"],
    indices = [Index(value = ["uploadState", "hourStartMs"])],
)
data class PlayLogEntity(
    val hourStartMs: Long,
    val slotIndex: Int,
    val kind: String,
    // Column keeps its old name so no migration is needed and unsent rows survive the update.
    @ColumnInfo(name = "bookingId") val campaignId: String?,
    val mediaAssetId: String?,
    val externalRef: String?,
    val playCount: Int,
    val playedMs: Long,
    val errorCount: Int,
    val uploadState: String,
    val rejectionReason: String?,
    val uploadedAtMs: Long?,
    val updatedAtMs: Long,
)

/**
 * Per-creative airtime inside one slot-hour.
 *
 * The server stores a single mediaAssetId per row, but server-side rotation can put several
 * creatives through one slot within an hour. These tallies are what decide which one the row
 * names, and keeping them on disk rather than in memory is what makes a crash mid-hour cost
 * nothing.
 */
@Entity(
    tableName = "play_log_media_tally",
    primaryKeys = ["hourStartMs", "slotIndex", "mediaAssetId"],
)
data class PlayLogTallyEntity(
    val hourStartMs: Long,
    val slotIndex: Int,
    val mediaAssetId: String,
    val playCount: Int,
    val playedMs: Long,
)
