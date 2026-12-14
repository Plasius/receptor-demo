package hu.receptor.player.security

import android.app.admin.DevicePolicyManager
import android.content.Context
import android.os.Build
import hu.receptor.player.admin.PlayerDeviceAdminReceiver
import hu.receptor.player.data.network.dto.HardwareInfo
import java.io.File

/**
 * The asset register for the anti-theft heartbeat field: MAC addresses and model. No serial
 * number (operator decision, 2026-10-30).
 *
 * The Wi-Fi MAC comes through the device-owner API, because Android 11 hides it from apps
 * otherwise. The Ethernet MAC is read from sysfs, which this firmware leaves readable; where
 * it is not, the field is simply left out.
 */
object HardwareIdentity {

    fun read(context: Context): HardwareInfo = HardwareInfo(
        wifiMac = runCatching {
            context.getSystemService(DevicePolicyManager::class.java)
                .getWifiMacAddress(PlayerDeviceAdminReceiver.componentName(context))
        }.getOrNull()?.lowercase(),
        ethMac = runCatching { File("/sys/class/net/eth0/address").readText().trim() }.getOrNull()
            ?.lowercase()?.takeIf { MAC.matches(it) && it != "00:00:00:00:00:00" },
        model = Build.MODEL,
    )

    private val MAC = Regex("^[0-9a-f]{2}(:[0-9a-f]{2}){5}$")
}
