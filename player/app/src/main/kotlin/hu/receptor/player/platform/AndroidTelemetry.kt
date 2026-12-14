package hu.receptor.player.platform

import android.app.ActivityManager
import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Debug
import android.os.PowerManager
import android.os.StatFs
import android.os.SystemClock
import hu.receptor.player.feature.sync.DeviceTelemetryProvider

/**
 * Self-reported device health for the heartbeat.
 *
 * Android has no usable SNMP or node_exporter equivalent — a sandboxed app cannot inspect
 * the OS the way a Linux agent does — so this is the fleet's entire view of whether 25
 * unattended screens are healthy. Every value is read defensively: a telemetry read that
 * threw would take down the heartbeat loop, and a silent device looks identical to a dead
 * one from the operator's side.
 */
class AndroidTelemetry(
    private val context: Context,
    private val appVersion: String,
) : DeviceTelemetryProvider {

    /** Device uptime, not process uptime: `elapsedRealtime` includes deep sleep. */
    override fun uptimeSec(): Long = SystemClock.elapsedRealtime() / 1000

    /**
     * Reported for the partition holding `filesDir`, which is where the media cache lives —
     * not the device total. On a 32 GB box with a shared partition those differ, and the
     * number an operator needs is "can this unit still take a creative?".
     */
    override fun freeStorageBytes(): Long = statFs { it.availableBytes }

    override fun totalStorageBytes(): Long = statFs { it.totalBytes }

    override fun freeMemoryBytes(): Long = runCatching {
        val info = ActivityManager.MemoryInfo()
        (context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager)
            .getMemoryInfo(info)
        info.availMem
    }.getOrDefault(0L)

    /** Native heap, for the slow-leak watch a 24/7 box needs. Not sent; used locally. */
    fun nativeHeapBytes(): Long = Debug.getNativeHeapAllocatedSize()

    override fun screenOn(): Boolean = runCatching {
        (context.getSystemService(Context.POWER_SERVICE) as PowerManager).isInteractive
    }.getOrDefault(true)

    override fun networkType(): String = runCatching {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val caps = cm.getNetworkCapabilities(cm.activeNetwork)
        when {
            caps == null -> UNKNOWN
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
            else -> UNKNOWN
        }
    }.getOrDefault(UNKNOWN)

    override fun appVersion(): String = appVersion

    private inline fun statFs(read: (StatFs) -> Long): Long =
        runCatching { read(StatFs(context.filesDir.absolutePath)) }.getOrDefault(0L)

    companion object {
        /**
         * The server's enum is wifi | ethernet | cellular, so an unknown transport has to
         * be reported as *something*. "wifi" is the honest default for this fleet: every
         * unit is 2.4 GHz Wi-Fi, so an unreadable transport is far more likely a transient
         * API failure than a genuinely different link.
         */
        private const val UNKNOWN = "wifi"

        fun hardwareInfo(widthPx: Int, heightPx: Int) =
            hu.receptor.player.feature.sync.RegistrationManager.HardwareInfo(
                androidVersion = Build.VERSION.RELEASE ?: "unknown",
                manufacturer = Build.MANUFACTURER ?: "unknown",
                model = Build.MODEL ?: "unknown",
                screenWidthPx = widthPx,
                screenHeightPx = heightPx,
            )
    }
}
