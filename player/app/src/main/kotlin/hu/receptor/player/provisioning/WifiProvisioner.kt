package hu.receptor.player.provisioning

import android.annotation.SuppressLint
import android.content.Context
import android.net.wifi.WifiConfiguration
import android.net.wifi.WifiManager
import hu.receptor.player.core.common.PlayerLog

/**
 * Configures the site's Wi-Fi from provisioning data.
 *
 * Done inside the app rather than over `adb shell cmd wifi` because that command is not
 * available to the shell UID on every build — a vivo device refused it outright with
 * `SecurityException: Uid 2000 does not have access to connect-network`. A device owner has
 * privileges the shell does not, so the app applies the network itself and the shell only
 * has to hand it the details.
 *
 * That matters beyond one phone: a kiosked unit cannot join a network from its own screen,
 * because lock task blocks Settings. If neither the shell nor the app can configure Wi-Fi,
 * a screen that cannot reach the network cannot be told how to.
 */
class WifiProvisioner(
    private val context: Context,
    private val log: PlayerLog,
) {

    /**
     * Adds and connects to [ssid]. Returns false if the platform refused, which the caller
     * should surface rather than swallow — a unit that silently has no network looks
     * identical to one that is merely slow to register.
     */
    // MissingPermission: getConfiguredNetworks demands ACCESS_FINE_LOCATION of ordinary
    // apps, and a device owner is exempt — it sees the networks it configured itself.
    // Declaring a location permission on an advertising player to satisfy a lint rule that
    // does not apply would be the wrong trade: it is a permission we neither need nor want
    // to justify to whoever reviews this fleet.
    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    fun connect(ssid: String, password: String?, connectNow: Boolean = true): Boolean {
        val manager = context.applicationContext
            .getSystemService(Context.WIFI_SERVICE) as? WifiManager ?: return false

        if (!manager.isWifiEnabled) {
            // setWifiEnabled is a no-op for ordinary apps on modern Android, but a device
            // owner is exempt.
            runCatching { manager.isWifiEnabled = true }
        }

        // WifiConfiguration is deprecated for ordinary apps in favour of network
        // suggestions, but suggestions only *offer* a network — the user still has to
        // accept a notification, which nobody is present to do on a signage screen. Device
        // owners retain the direct API precisely for this case.
        val config = WifiConfiguration().apply {
            SSID = "\"$ssid\""
            if (password.isNullOrEmpty()) {
                allowedKeyManagement.set(WifiConfiguration.KeyMgmt.NONE)
            } else {
                preSharedKey = "\"$password\""
                allowedKeyManagement.set(WifiConfiguration.KeyMgmt.WPA_PSK)
            }
        }

        return runCatching {
            // Reuse an existing entry for the same SSID rather than stacking duplicates
            // each time a unit is re-provisioned.
            val existing = manager.configuredNetworks
                ?.firstOrNull { it.SSID == config.SSID }
            val netId = if (existing != null) {
                config.networkId = existing.networkId
                manager.updateNetwork(config)
            } else {
                manager.addNetwork(config)
            }

            if (netId == -1) {
                log.e(TAG, "Wi-Fi configuration for '$ssid' was refused by the platform")
                return false
            }
            // connectNow=false saves the network and leaves the current one alone. The fleet
            // routine needs that: it provisions over the technician's hotspot and must keep
            // its adb connection to the end; the unit joins the site network by itself once
            // the hotspot is switched off.
            manager.enableNetwork(netId, /* attemptConnect = */ connectNow)
            if (connectNow) manager.reconnect()
            log.i(TAG, "Configured Wi-Fi '$ssid' (netId $netId)")
            true
        }.getOrElse {
            log.e(TAG, "Could not configure Wi-Fi '$ssid'", it)
            false
        }
    }

    /**
     * Removes every saved network named [ssid] that this app created.
     *
     * The other half of [connect], for handing a unit back: on Android 9 the shell has no
     * command to forget a network, but the app that created one may remove it. Networks the
     * operator or the supplier added by hand are untouched — the platform refuses those.
     * Returns how many were removed.
     */
    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    fun forget(ssid: String): Int {
        val manager = context.applicationContext
            .getSystemService(Context.WIFI_SERVICE) as? WifiManager ?: return 0
        val quoted = "\"$ssid\""
        return runCatching {
            manager.configuredNetworks.orEmpty()
                .filter { it.SSID == quoted }
                .count { manager.removeNetwork(it.networkId) }
                .also { if (it > 0) runCatching { manager.saveConfiguration() } }
                .also { log.i(TAG, "Forgot $it network(s) named '$ssid'") }
        }.getOrElse {
            log.e(TAG, "Could not forget Wi-Fi '$ssid'", it)
            0
        }
    }

    private companion object { const val TAG = "WifiProvisioner" }
}
