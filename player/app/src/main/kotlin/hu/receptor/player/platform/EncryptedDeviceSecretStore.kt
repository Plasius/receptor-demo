package hu.receptor.player.platform

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.data.network.DeviceSecretStore

/**
 * Holds the device secret in EncryptedSharedPreferences, cached in memory.
 *
 * Two deliberate choices:
 *
 * **Read once, cache in memory.** The keystore is slow, and the auth interceptor runs on
 * every request including a 60-second heartbeat forever.
 *
 * **Never crash on keystore failure.** On AOSP builds the AndroidKeyStore can throw after
 * keystore corruption or certain factory-reset-like events. This class is constructed on
 * the path to playout, so an uncaught throw would leave a 55" screen stuck at boot — and
 * every one of those costs a physical visit to a site. Instead the store is rebuilt from
 * scratch and the unit falls back to "awaiting registration", which an operator can fix
 * remotely by issuing a new token.
 */
class EncryptedDeviceSecretStore(
    private val context: Context,
    private val log: PlayerLog,
) : DeviceSecretStore {

    private val prefs: SharedPreferences = openOrRecreate()

    @Volatile private var cachedSecret: String? = prefs.getString(KEY_SECRET, null)
    @Volatile private var cachedDeviceId: String? = prefs.getString(KEY_DEVICE_ID, null)

    override fun deviceSecret(): String? = cachedSecret
    override fun deviceId(): String? = cachedDeviceId

    /** The human-readable id from master data, e.g. `VBX-NYUG-01`. For diagnostics. */
    fun assetId(): String? = prefs.getString(KEY_ASSET_ID, null)

    override fun store(deviceId: String, deviceSecret: String, assetId: String) {
        cachedSecret = deviceSecret
        cachedDeviceId = deviceId
        hu.receptor.player.status.PlayerStatus.assetId = assetId
        // commit(), not apply(): the secret is returned by the server exactly once. If the
        // process dies before an async write lands, an operator has to issue a new token
        // and physically revisit the unit. The blocking write is worth it, once.
        prefs.edit()
            .putString(KEY_DEVICE_ID, deviceId)
            .putString(KEY_SECRET, deviceSecret)
            .putString(KEY_ASSET_ID, assetId)
            .commit()
    }

    override fun clear() {
        cachedSecret = null
        cachedDeviceId = null
        prefs.edit().clear().commit()
    }

    private fun openOrRecreate(): SharedPreferences =
        try {
            open()
        } catch (t: Throwable) {
            log.e(TAG, "Encrypted store unreadable; recreating and awaiting re-registration", t)
            context.deleteSharedPreferences(FILE)
            try {
                open()
            } catch (fatal: Throwable) {
                // Even a fresh store failed. Degrade to an in-memory store rather than
                // crashing: the unit will keep playing whatever it has cached, and can be
                // recovered remotely once the keystore is usable again.
                log.e(TAG, "Encrypted store unavailable; falling back to memory only", fatal)
                InMemoryPrefs()
            }
        }

    private fun open(): SharedPreferences {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        return EncryptedSharedPreferences.create(
            context,
            FILE,
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
    }

    private companion object {
        const val TAG = "SecretStore"
        const val FILE = "device_secret"
        const val KEY_DEVICE_ID = "deviceId"
        const val KEY_SECRET = "deviceSecret"
        const val KEY_ASSET_ID = "assetId"
    }
}
