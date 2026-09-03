package hu.receptor.player.data.db

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Transaction

@Dao
interface PlayLogDao {

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertEntry(row: PlayLogEntity)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertTally(row: PlayLogTallyEntity)

    @Query("SELECT * FROM play_log_media_tally WHERE hourStartMs = :hour AND slotIndex = :slot")
    suspend fun tallies(hour: Long, slot: Int): List<PlayLogTallyEntity>

    @Query("SELECT * FROM play_log WHERE hourStartMs = :hour AND slotIndex = :slot")
    suspend fun entry(hour: Long, slot: Int): PlayLogEntity?

    /**
     * Never returns the hour still in progress: an incomplete hour uploaded early would be
     * overwritten by its own completed version, which works, but wastes a round trip per
     * slot and muddies the created/updated counts an operator reads.
     */
    @Query(
        """SELECT * FROM play_log
           WHERE uploadState = 'PENDING' AND hourStartMs < :openHourStartMs
           ORDER BY hourStartMs, slotIndex LIMIT :limit"""
    )
    suspend fun pendingBefore(openHourStartMs: Long, limit: Int): List<PlayLogEntity>

    @Query("SELECT COUNT(DISTINCT hourStartMs) FROM play_log WHERE uploadState = 'PENDING'")
    suspend fun pendingHourCount(): Int

    @Query(
        """UPDATE play_log SET uploadState = 'UPLOADED', uploadedAtMs = :atMs
           WHERE hourStartMs = :hour AND slotIndex = :slot"""
    )
    suspend fun markUploaded(hour: Long, slot: Int, atMs: Long)

    @Query(
        """UPDATE play_log SET uploadState = 'REJECTED_PERMANENT', rejectionReason = :reason,
           updatedAtMs = :atMs WHERE hourStartMs = :hour AND slotIndex = :slot"""
    )
    suspend fun markRejected(hour: Long, slot: Int, reason: String, atMs: Long)

    @Query("DELETE FROM play_log WHERE uploadState = 'UPLOADED' AND uploadedAtMs < :beforeMs")
    suspend fun pruneUploaded(beforeMs: Long)

    /**
     * A hard floor on the table, independent of upload state.
     *
     * Without it, a device left deactivated or permanently failing to upload would grow the
     * table forever. The server rejects anything older than 60 days anyway, so rows past
     * that point are unusable as evidence and only consume storage on a 32 GB box.
     */
    @Query("DELETE FROM play_log WHERE hourStartMs < :cutoffMs")
    suspend fun pruneOlderThan(cutoffMs: Long)

    @Query("DELETE FROM play_log_media_tally WHERE hourStartMs < :cutoffMs")
    suspend fun pruneTalliesOlderThan(cutoffMs: Long)

    @Transaction
    suspend fun prune(uploadedBeforeMs: Long, hardCutoffMs: Long) {
        pruneUploaded(uploadedBeforeMs)
        pruneOlderThan(hardCutoffMs)
        pruneTalliesOlderThan(hardCutoffMs)
    }
}
