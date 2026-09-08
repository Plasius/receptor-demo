package hu.receptor.player.platform

import android.content.Context
import hu.receptor.player.core.common.PlayerLog
import java.io.File

/**
 * Gives the player a storage context that is readable **before the device is unlocked**.
 *
 * Android encrypts app data with a key derived from the user's lock credential. Until
 * someone unlocks the device once after a reboot, that data is unreadable and a normal app
 * cannot start at all. On a phone that is invisible — you unlock it anyway. On a screen
 * bolted to a wall it means the display stays dark after every power cut until a human
 * arrives, which defeats the entire purpose.
 *
 * Device-protected storage is available from the moment the system boots. The trade is that
 * it is not credential-encrypted — and for this app that costs nothing real:
 *
 *  - there is no personal data on a signage player; the content is public advertising;
 *  - fleet units are provisioned with **no lock screen at all**, so their credential
 *    encryption is already derived from an empty credential and protects nothing;
 *  - the one sensitive value, the device secret, stays inside EncryptedSharedPreferences
 *    with an AndroidKeyStore key, which is unchanged by this.
 *
 * Existing data is migrated on first use, so an already-provisioned unit keeps its
 * registration, its cached creatives and — most importantly — its unuploaded proof-of-play.
 */
object DeviceStorage {

    private const val TAG = "DeviceStorage"

    /** Databases and preference files to bring across from credential-encrypted storage. */
    private val DATABASES = listOf("player.db")
    private val PREFERENCES = listOf(
        "player_config", "device_secret", "transfer_stats", "service_liveness",
    )

    @Volatile private var migrated = false

    /**
     * The context every persistent component should use.
     *
     * Safe to call repeatedly: the migration helpers are no-ops once there is nothing left
     * to move.
     */
    @Synchronized
    fun context(appContext: Context, log: PlayerLog = PlayerLog.NoOp): Context {
        val protected = appContext.createDeviceProtectedStorageContext()
        if (!migrated) {
            migrate(protected, appContext, log)
            migrated = true
        }
        return protected
    }

    private fun migrate(protected: Context, credential: Context, log: PlayerLog) {
        var moved = 0

        DATABASES.forEach { name ->
            runCatching {
                if (protected.moveDatabaseFrom(credential, name)) moved++
            }.onFailure { log.w(TAG, "Could not migrate database $name", it) }
        }

        PREFERENCES.forEach { name ->
            runCatching {
                if (protected.moveSharedPreferencesFrom(credential, name)) moved++
            }.onFailure { log.w(TAG, "Could not migrate preferences $name", it) }
        }

        // The media cache is plain files, so it has to be moved by hand. Moving rather than
        // re-downloading matters: re-fetching a loop is ~140MB against a 10GB monthly
        // budget, and the whole design exists to avoid exactly that.
        moved += moveTree(File(credential.filesDir, "media"), File(protected.filesDir, "media"), log)
        moved += moveTree(File(credential.filesDir, "logs"), File(protected.filesDir, "logs"), log)

        if (moved > 0) {
            log.i(TAG, "Migrated $moved item(s) to device-protected storage")
        }
    }

    /**
     * Moves a directory tree across the storage boundary.
     *
     * **Copy-then-delete, not `renameTo`.** Credential-encrypted and device-protected
     * storage are separate filesystems, so a rename between them always fails — and it
     * fails by returning `false`, not by throwing. The first version of this counted only
     * successes, so every media file silently stayed behind and the unit came up with an
     * empty cache: ~140 MB of creatives it already had, ready to be downloaded again
     * against a 10 GB monthly budget.
     */
    private fun moveTree(from: File, to: File, log: PlayerLog): Int {
        if (!from.isDirectory) return 0
        var count = 0
        runCatching {
            to.mkdirs()
            from.listFiles()?.forEach { child ->
                val target = File(to, child.name)
                if (child.isDirectory) {
                    count += moveTree(child, target, log)
                } else if (!target.exists()) {
                    // Rename first — free when it works — then fall back to a copy.
                    if (child.renameTo(target)) {
                        count++
                    } else {
                        runCatching {
                            child.inputStream().use { input ->
                                target.outputStream().use { output -> input.copyTo(output) }
                            }
                            // Only drop the original once the copy is safely in place.
                            if (target.length() == child.length()) {
                                child.delete()
                                count++
                            } else {
                                target.delete()
                                log.w(TAG, "Short copy migrating ${child.name}; left in place")
                            }
                        }.onFailure { log.w(TAG, "Could not copy ${child.name}", it) }
                    }
                }
            }
            from.delete()
        }.onFailure { log.w(TAG, "Could not migrate ${from.name}", it) }
        return count
    }
}
