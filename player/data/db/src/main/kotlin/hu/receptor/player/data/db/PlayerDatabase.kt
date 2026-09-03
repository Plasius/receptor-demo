package hu.receptor.player.data.db

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase

@Database(
    entities = [
        CachedMediaEntity::class,
        LoopSnapshotEntity::class,
        LoopSlotEntity::class,
        PlayLogEntity::class,
        PlayLogTallyEntity::class,
    ],
    version = 2,
    exportSchema = true,
)
abstract class PlayerDatabase : RoomDatabase() {

    abstract fun cachedMedia(): CachedMediaDao
    abstract fun loops(): LoopDao
    abstract fun playLog(): PlayLogDao

    companion object {

        /**
         * Adds proof-of-play storage.
         *
         * Written as a real migration rather than a version bump with destructive fallback,
         * because from this version onward the database holds evidence that cannot be
         * regenerated. Devices already in the field carry a v1 database, so this path runs
         * for real.
         */
        val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL(
                    """CREATE TABLE IF NOT EXISTS `play_log` (
                        `hourStartMs` INTEGER NOT NULL,
                        `slotIndex` INTEGER NOT NULL,
                        `kind` TEXT NOT NULL,
                        `bookingId` TEXT,
                        `mediaAssetId` TEXT,
                        `externalRef` TEXT,
                        `playCount` INTEGER NOT NULL,
                        `playedMs` INTEGER NOT NULL,
                        `errorCount` INTEGER NOT NULL,
                        `uploadState` TEXT NOT NULL,
                        `rejectionReason` TEXT,
                        `uploadedAtMs` INTEGER,
                        `updatedAtMs` INTEGER NOT NULL,
                        PRIMARY KEY(`hourStartMs`, `slotIndex`))"""
                )
                db.execSQL(
                    """CREATE INDEX IF NOT EXISTS `index_play_log_uploadState_hourStartMs`
                        ON `play_log` (`uploadState`, `hourStartMs`)"""
                )
                db.execSQL(
                    """CREATE TABLE IF NOT EXISTS `play_log_media_tally` (
                        `hourStartMs` INTEGER NOT NULL,
                        `slotIndex` INTEGER NOT NULL,
                        `mediaAssetId` TEXT NOT NULL,
                        `playCount` INTEGER NOT NULL,
                        `playedMs` INTEGER NOT NULL,
                        PRIMARY KEY(`hourStartMs`, `slotIndex`, `mediaAssetId`))"""
                )
            }
        }

        fun create(context: Context): PlayerDatabase =
            Room.databaseBuilder(context, PlayerDatabase::class.java, "player.db")
                // fallbackToDestructiveMigration is deliberately NOT set. From Phase 4 this
                // database holds unuploaded proof-of-play, and a destructive migration would
                // silently discard billing evidence during an app update. A failed migration
                // that stops the app is recoverable; lost evidence is not.
                .addMigrations(MIGRATION_1_2)
                .build()
    }
}
