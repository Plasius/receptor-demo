package hu.receptor.player.data.db

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Transaction

@Dao
interface CachedMediaDao {

    /** The only cache-hit query in the app. */
    @Query("SELECT * FROM cached_media WHERE contentHash = :hash AND state = 'VERIFIED'")
    suspend fun findVerified(hash: String): CachedMediaEntity?

    @Query("SELECT * FROM cached_media WHERE contentHash = :hash")
    suspend fun find(hash: String): CachedMediaEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(row: CachedMediaEntity)

    @Query("UPDATE cached_media SET lastReferencedAtMs = :atMs WHERE contentHash = :hash")
    suspend fun touch(hash: String, atMs: Long)

    @Query("DELETE FROM cached_media WHERE contentHash = :hash")
    suspend fun delete(hash: String)

    @Query("SELECT * FROM cached_media")
    suspend fun all(): List<CachedMediaEntity>
}

@Dao
interface LoopDao {

    @Query("SELECT * FROM loop_snapshot WHERE state = :state LIMIT 1")
    suspend fun snapshotInState(state: String): LoopSnapshotEntity?

    @Query("SELECT * FROM loop_slot WHERE fingerprint = :fingerprint ORDER BY slotIndex")
    suspend fun slots(fingerprint: String): List<LoopSlotEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertSnapshot(snapshot: LoopSnapshotEntity)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertSlots(slots: List<LoopSlotEntity>)

    @Query("UPDATE loop_snapshot SET state = :state WHERE fingerprint = :fingerprint")
    suspend fun setState(fingerprint: String, state: String)

    @Query("UPDATE loop_snapshot SET state = '${LoopState.RETIRED}' WHERE state = '${LoopState.ACTIVE}'")
    suspend fun retireActive()

    @Query("DELETE FROM loop_snapshot WHERE state = '${LoopState.RETIRED}' AND fetchedAtMs < :cutoffMs")
    suspend fun purgeRetiredBefore(cutoffMs: Long)

    @Query("DELETE FROM loop_slot WHERE fingerprint NOT IN (SELECT fingerprint FROM loop_snapshot)")
    suspend fun purgeOrphanSlots()

    /**
     * Promotes a fully-downloaded loop to ACTIVE in one transaction.
     *
     * Atomic on purpose: a crash midway must not leave two ACTIVE loops or none. "Never
     * play a partially downloaded loop" is only a real guarantee if the promotion itself
     * cannot be observed half-done.
     */
    @Transaction
    suspend fun promote(fingerprint: String) {
        retireActive()
        setState(fingerprint, LoopState.ACTIVE)
    }

    @Transaction
    suspend fun saveResolved(snapshot: LoopSnapshotEntity, slots: List<LoopSlotEntity>) {
        insertSnapshot(snapshot)
        insertSlots(slots)
    }
}
