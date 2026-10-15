package hu.receptor.player.provisioning

import android.content.Context
import android.content.SharedPreferences

/**
 * The Wi-Fi networks this unit was given through provisioning (`SET_WIFI`).
 *
 * Kept so [WifiKeeper] only ever reconnects to networks we were told to use — never one the
 * supplier or a technician saved by hand. Android does not reliably tell an app which saved
 * networks it created, so we remember the names ourselves.
 */
class ProvisionedNetworks(context: Context) {

    // The context as given — never applicationContext, which leaves device-protected storage (D39).
    private val prefs: SharedPreferences = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    val ssids: Set<String> get() = prefs.getStringSet(KEY_SSIDS, emptySet()).orEmpty().toSet()

    fun add(ssid: String) {
        prefs.edit().putStringSet(KEY_SSIDS, ssids + ssid).apply()
    }

    fun remove(ssid: String) {
        prefs.edit().putStringSet(KEY_SSIDS, ssids - ssid).apply()
    }

    private companion object {
        const val FILE = "provisioned_networks"
        const val KEY_SSIDS = "ssids"
    }
}
