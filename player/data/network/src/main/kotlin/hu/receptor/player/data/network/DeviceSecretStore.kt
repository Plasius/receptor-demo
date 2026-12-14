package hu.receptor.player.data.network

/**
 * Supplies the bearer credential. Implemented in :app over EncryptedSharedPreferences.
 *
 * Read once into memory at startup rather than on every call: the keystore can be slow,
 * and on AOSP it can throw outright after keystore corruption. A crash on that path would
 * mean a screen stuck at boot, which costs a physical site visit.
 */
interface DeviceSecretStore {
    /** Null until the unit has redeemed its registration token. */
    fun deviceSecret(): String?
    fun deviceId(): String?
    fun store(deviceId: String, deviceSecret: String, assetId: String)
    /** Called when the server answers 401: the secret is dead, the unit needs re-registering. */
    fun clear()
}
