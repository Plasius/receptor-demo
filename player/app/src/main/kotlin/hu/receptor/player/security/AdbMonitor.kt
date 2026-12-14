package hu.receptor.player.security

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.database.ContentObserver
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.core.content.ContextCompat
import hu.receptor.player.platform.DeviceStorage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.File

/**
 * Debug-connection events for the tamper log (player-api 2026-12-07). Only what the unit can
 * really see:
 *
 * - `adb_enabled` / `adb_disabled` — `Settings.Global` `adb_enabled` (detail `usb`) or
 *   `adb_wifi_enabled` (detail `wifi`) changed. A change while the app was not running is
 *   reported at the next start.
 * - `adb_connected` / `adb_disconnected` `tcp <ip>` — an established TCP connection to adbd's
 *   port, read from `/proc/net/tcp{,6}` (adbd's listening sockets are the ones owned by the
 *   shell uid, plus 5555). A connection must be seen on two polls in a row, so a port scan does
 *   not count; loopback is ignored. The host key fingerprint is not readable by the app
 *   (`/data/misc/adb` and other apps' logcat are closed to it), so it is left out.
 * - `adb_connected` / `adb_disconnected` `usb` — the system's `USB_STATE`: a computer is
 *   connected to the unit's USB device port, has configured it, and the adb function is on.
 *
 * Nothing here may affect playout: every step swallows its own failures.
 */
class AdbMonitor(
    private val context: Context,
    private val record: (type: String, detail: String?) -> Unit,
) {
    private val prefs = DeviceStorage.context(context).getSharedPreferences(FILE, Context.MODE_PRIVATE)
    private val resolver = context.contentResolver
    private val tcp = TcpTracker(prefs.getStringSet(KEY_TCP, emptySet()).orEmpty())
    private var observer: ContentObserver? = null
    private var receiver: BroadcastReceiver? = null

    fun start(scope: CoroutineScope) {
        runCatching { checkSettings() }
        runCatching { watchSettings() }
        runCatching { watchUsbState() }
        scope.launch(Dispatchers.IO) {
            while (isActive) {
                runCatching { pollTcp() }
                delay(POLL_MS)
            }
        }
    }

    fun stop() {
        observer?.let { runCatching { resolver.unregisterContentObserver(it) } }
        receiver?.let { runCatching { context.unregisterReceiver(it) } }
    }

    private fun watchSettings() {
        val o = object : ContentObserver(Handler(Looper.getMainLooper())) {
            override fun onChange(selfChange: Boolean) { runCatching { checkSettings() } }
        }
        SETTINGS.keys.forEach { resolver.registerContentObserver(Settings.Global.getUriFor(it), false, o) }
        observer = o
    }

    @Synchronized
    private fun checkSettings() {
        SETTINGS.forEach { (key, label) ->
            val now = Settings.Global.getInt(resolver, key, 0) != 0
            val stored = "setting.$key"
            if (prefs.contains(stored) && prefs.getBoolean(stored, now) != now) {
                record(if (now) "adb_enabled" else "adb_disabled", label)
            }
            prefs.edit().putBoolean(stored, now).commit()
        }
    }

    private fun watchUsbState() {
        val r = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                runCatching {
                    val on = intent.getBooleanExtra("connected", false) &&
                        intent.getBooleanExtra("configured", false) && intent.getBooleanExtra("adb", false)
                    onUsb(on)
                }
            }
        }
        // Sticky: the current state arrives at once.
        ContextCompat.registerReceiver(context, r, IntentFilter(ACTION_USB_STATE), ContextCompat.RECEIVER_NOT_EXPORTED)
        receiver = r
    }

    @Synchronized
    private fun onUsb(on: Boolean) {
        val was = prefs.getBoolean(KEY_USB, false)
        if (on == was) return
        prefs.edit().putBoolean(KEY_USB, on).commit()
        record(if (on) "adb_connected" else "adb_disconnected", "usb")
    }

    private fun pollTcp() {
        val text = listOf("/proc/net/tcp", "/proc/net/tcp6").mapNotNull { runCatching { File(it).readText() }.getOrNull() }
        if (text.isEmpty()) return // unreadable: report nothing rather than a guess
        val sessions = ProcNetTcp.adbSessions(ProcNetTcp.parse(text.joinToString("\n")))
        val change = tcp.update(sessions)
        change.connected.forEach { record("adb_connected", "tcp ${it.substringBeforeLast(':')}") }
        change.disconnected.forEach { record("adb_disconnected", "tcp ${it.substringBeforeLast(':')}") }
        if (change.connected.isNotEmpty() || change.disconnected.isNotEmpty()) {
            prefs.edit().putStringSet(KEY_TCP, tcp.reported).commit()
        }
    }

    /** Reports a session once it was seen twice in a row, and its end once it was reported. */
    class TcpTracker(reported: Set<String>) {
        var reported: Set<String> = reported; private set
        private var seenOnce: Set<String> = emptySet()

        data class Change(val connected: List<String>, val disconnected: List<String>)

        fun update(now: Set<String>): Change {
            val connected = now.filter { it in seenOnce && it !in reported }
            val disconnected = reported.filter { it !in now }
            reported = reported - disconnected.toSet() + connected
            seenOnce = now
            return Change(connected, disconnected)
        }
    }

    private companion object {
        const val FILE = "adb_monitor"
        const val KEY_USB = "usbAdb"
        const val KEY_TCP = "tcpSessions"
        const val POLL_MS = 5_000L
        const val ACTION_USB_STATE = "android.hardware.usb.action.USB_STATE"
        val SETTINGS = mapOf("adb_enabled" to "usb", "adb_wifi_enabled" to "wifi")
    }
}

/** `/proc/net/tcp` and `tcp6` parsing, pure for tests. */
object ProcNetTcp {

    data class Socket(val localPort: Int, val remoteIp: String, val remotePort: Int, val state: Int, val uid: Int)

    fun parse(text: String): List<Socket> = text.lineSequence().mapNotNull { line ->
        val f = line.trim().split(Regex("\\s+"))
        if (f.size < 8 || !f[0].endsWith(":")) return@mapNotNull null
        runCatching {
            val (_, localPort) = f[1].split(':')
            val (remIp, remPort) = f[2].split(':')
            Socket(localPort.toInt(16), ip(remIp) ?: return@mapNotNull null, remPort.toInt(16), f[3].toInt(16), f[7].toInt())
        }.getOrNull()
    }.toList()

    /** `ip:port` of every established, non-loopback connection to a port adbd listens on. */
    fun adbSessions(sockets: List<Socket>): Set<String> {
        val ports = sockets.filter { it.state == LISTEN && (it.uid == SHELL_UID || it.localPort == ADB_TCP_PORT) }
            .map { it.localPort }.toSet()
        return sockets.filter { it.state == ESTABLISHED && it.localPort in ports && !loopback(it.remoteIp) }
            .map { "${it.remoteIp}:${it.remotePort}" }.toSet()
    }

    /** Kernel hex: 32-bit words in host (little-endian) order. IPv4-mapped IPv6 comes back as IPv4. */
    internal fun ip(hex: String): String? = when (hex.length) {
        8 -> v4(hex)
        32 -> {
            val words = hex.chunked(8)
            if (words[0] == "00000000" && words[1] == "00000000" && words[2] == "FFFF0000") v4(words[3])
            else words.flatMap { w -> w.chunked(2).reversed() }.chunked(2)
                .joinToString(":") { (a, b) -> (a + b).trimStart('0').ifEmpty { "0" } }.lowercase()
        }
        else -> null
    }

    private fun v4(word: String) = word.chunked(2).reversed().joinToString(".") { it.toInt(16).toString() }

    private fun loopback(ip: String) = ip.startsWith("127.") || ip == "0:0:0:0:0:0:0:1"

    private const val ESTABLISHED = 0x01
    private const val LISTEN = 0x0A
    private const val SHELL_UID = 2000
    private const val ADB_TCP_PORT = 5555
}
