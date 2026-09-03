package hu.receptor.player.data.db

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase

@Database(
    entities = [CachedMediaEntity::class, LoopSnapshotEntity::class, LoopSlotEntity::class],
    version = 1,
    exportSchema = true,
)
abstract class PlayerDatabase : RoomDatabase() {

    abstract fun cachedMedia(): CachedMediaDao
    abstract fun loops(): LoopDao

    companion object {
        fun create(context: Context): PlayerDatabase =
            Room.databaseBuilder(context, PlayerDatabase::class.java, "player.db")
                // fallbackToDestructiveMigration is deliberately NOT set. From Phase 4 this
                // database holds unuploaded proof-of-play, and a destructive migration would
                // silently discard billing evidence during an app update. A failed migration
                // that stops the app is recoverable; lost evidence is not.
                .build()
    }
}
