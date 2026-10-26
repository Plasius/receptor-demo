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

    /** True when the keystore is unusable and the secret lives in plain app-private prefs. */
    @Volatile var isPlain: Boolean = false
        private set

    private fun openOrRecreate(): SharedPreferences {
        // A unit that has already fallen back keeps using its plain store: the keystore on
        // that firmware is broken, and probing it again would only find a different (empty)
        // encrypted store and "lose" the registration.
        val plain = context.getSharedPreferences(PLAIN_FILE, Context.MODE_PRIVATE)
        if (plain.contains(KEY_SECRET)) {
            isPlain = true
            return plain
        }
        return try {
            open()
        } catch (t: Throwable) {
            log.e(TAG, "Encrypted store unreadable; recreating and awaiting re-registration", t)
            context.deleteSharedPreferences(FILE)
            try {
                open()
            } catch (fatal: Throwable) {
                // The keystore itself is broken — seen on the shipping RK3566 firmware
                // (generateKey fails with -1000 on every call). An in-memory store, the old
                // fallback, registered fine and then lost the secret on the next restart,
                // stranding the unit and burning its single-use token. App-private prefs
                // (device-protected, mode private) survive restarts; without a working
                // keystore the secret cannot be encrypted at rest on this hardware anyway.
                log.e(TAG, "Keystore unusable; storing the device secret unencrypted in app-private storage", fatal)
                isPlain = true
                plain
            }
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
        const val PLAIN_FILE = "device_secret_plain"
        const val KEY_DEVICE_ID = "deviceId"
        const val KEY_SECRET = "deviceSecret"
        const val KEY_ASSET_ID = "assetId"
    }
}
