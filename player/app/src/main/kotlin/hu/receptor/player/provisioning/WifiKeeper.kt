package hu.receptor.player.provisioning

import android.annotation.SuppressLint
import android.content.Context
import android.net.ConnectivityManager
import android.net.wifi.WifiManager
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.kiosk.KioskController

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
            val saved = wifi.configuredNetworks.orEmpty()
            val candidates = networks.ssids.filter { ssid -> saved.any { it.SSID == "\"$ssid\"" } }
            val ssid = policy.onTick(nowMs, online, candidates) ?: return

            if (!wifi.isWifiEnabled) runCatching { wifi.isWifiEnabled = true }
            val id = saved.first { it.SSID == "\"$ssid\"" }.networkId
            val accepted = wifi.enableNetwork(id, true)
            wifi.reconnect()
            log.w(TAG, "Offline; explicitly asked to join provisioned Wi-Fi '$ssid' (accepted=$accepted)")
        }.onFailure { log.w(TAG, "Wi-Fi keeper tick failed", it) }
    }

    private companion object { const val TAG = "WifiKeeper" }
}
