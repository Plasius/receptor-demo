package hu.receptor.player.provisioning

import android.annotation.SuppressLint
import android.content.Context
import android.net.ConnectivityManager
import android.net.wifi.WifiManager
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.kiosk.KioskController
import hu.receptor.player.kiosk.KioskMaintenance

/**
 * Reconnects an offline unit to the networks it was provisioned with (see [WifiKeeperPolicy]).
 *
 * Driven by the service's one-minute liveness tick. Device owner only: the explicit connect
 * is a device-owner privilege, and on a development phone this must not fight the user.
 */
class WifiKeeper(
    private val context: Context,
    private val log: PlayerLog,
    private val policy: WifiKeeperPolicy = WifiKeeperPolicy(),
) {
    private val networks = ProvisionedNetworks(context)

    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    fun tick(nowMs: Long) {
        runCatching {
            if (!KioskController(context).isDeviceOwner) return
            val connectivity = context.getSystemService(ConnectivityManager::class.java) ?: return
            val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager ?: return

            val online = connectivity.activeNetwork != null
            if (policy.shouldEnableWifi(online, wifi.isWifiEnabled, KioskMaintenance.isOpen)) {
                log.w(TAG, "Offline with Wi-Fi switched off; switching it on")
                wifi.isWifiEnabled = true
            }
            val ssid = policy.onTick(nowMs, online, networks.ssids.toList()) ?: return

            // The platform may hide its saved list from us (it returned nothing to FORGET_WIFI on
            // DEMO-01-1 and 06-2). Then reconnect() is all we can ask for; it lets the platform
            // pick from its saved networks. The size in the log line settles whether this happens.
            val saved = wifi.configuredNetworks.orEmpty()
            val accepted = saved.firstOrNull { it.SSID == "\"$ssid\"" }?.let { wifi.enableNetwork(it.networkId, true) }
            val reconnecting = wifi.reconnect()
            log.w(TAG, "Offline; asked to join Wi-Fi '$ssid' (saved list ${saved.size}, accepted=$accepted, reconnect=$reconnecting)")
        }.onFailure { log.w(TAG, "Wi-Fi keeper tick failed", it) }
    }

    /** The connection as it stands, for the outage report. Reads only. */
    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    fun snapshot(): OutageSample {
        val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        val info = wifi.connectionInfo
        return OutageSample(
            wifiEnabled = wifi.isWifiEnabled,
            hasNetwork = context.getSystemService(ConnectivityManager::class.java)?.activeNetwork != null,
            wifiState = info?.supplicantState?.name ?: "UNKNOWN",
            rssi = info?.rssi?.takeIf { it > NO_SIGNAL_RSSI },
            savedNetworks = wifi.configuredNetworks.orEmpty().size,
            temperatureC = runCatching {
                java.io.File("/sys/class/thermal/thermal_zone0/temp").readText().trim().toInt() / 1000
            }.getOrNull(),
        )
    }

    private companion object {
        const val TAG = "WifiKeeper"
        /** What Android reports when not associated. */
        const val NO_SIGNAL_RSSI = -127
    }
}
