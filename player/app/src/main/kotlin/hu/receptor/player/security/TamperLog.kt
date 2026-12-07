package hu.receptor.player.security

import android.content.Context
import android.provider.Settings
import hu.receptor.player.core.time.HourBoundaries
import hu.receptor.player.data.network.dto.TamperEvent
import hu.receptor.player.platform.DeviceStorage
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import java.util.UUID

/**
 * The anti-theft tamper log (player-api 2026-10-29): a small persisted queue the heartbeat
 * drains, each event resent until the server acknowledges its id.
 *
 * Events: `boot` (with the system boot count), `shutdown_clean` / `power_loss` (judged at the
 * next boot from a flag the shutdown broadcast leaves), `usb_attached` (detail from [UsbIdentity]), `pin_ok`, `pin_failed`,
 * `adb_connected` / `adb_disconnected` / `adb_enabled` / `adb_disabled` (from [AdbMonitor]).
 * Display only on the server; nothing here may ever affect playout, so every call swallows
 * its own failures.
 */
class TamperLog(context: Context) {

    private val prefs = DeviceStorage.context(context).getSharedPreferences(FILE, Context.MODE_PRIVATE)
    private val resolver = context.contentResolver
    private val json = Json { ignoreUnknownKeys = true }
    private val serializer = ListSerializer(TamperEvent.serializer())

    fun record(type: String, atMs: Long = System.currentTimeMillis(), detail: String? = null) = synchronized(LOCK) {
        runCatching {
            val event = TamperEvent(UUID.randomUUID().toString(), type, HourBoundaries.formatUtc(atMs), detail?.take(200))
            save((load() + event).takeLast(MAX_QUEUED))
        }
        Unit
    }

    fun pending(): List<TamperEvent> = synchronized(LOCK) { runCatching { load() }.getOrDefault(emptyList()) }

    fun acknowledge(ids: List<String>) = synchronized(LOCK) {
        if (ids.isEmpty()) return@synchronized
        runCatching { save(load().filterNot { it.id in ids }) }
        Unit
    }

    /**
     * Once per boot, from the service: records `boot`, and how the previous run ended. The
     * first run of a build that has never seen a shutdown judges nothing, so an update does
     * not report a power loss that never happened.
     */
    fun onServiceStart(lastAliveMs: Long) = synchronized(LOCK) {
        runCatching {
            val bootCount = Settings.Global.getInt(resolver, Settings.Global.BOOT_COUNT, -1)
            if (bootCount == prefs.getInt(KEY_BOOT_COUNT, Int.MIN_VALUE)) return@runCatching // same boot, app restart
            val seenBefore = prefs.contains(KEY_BOOT_COUNT)
            val cleanAt = prefs.getLong(KEY_CLEAN_SHUTDOWN_AT, 0L)
            prefs.edit().putInt(KEY_BOOT_COUNT, bootCount).remove(KEY_CLEAN_SHUTDOWN_AT).commit()
            if (seenBefore) {
                if (cleanAt > 0) record("shutdown_clean", cleanAt)
                else record("power_loss", lastAliveMs.takeIf { it > 0 } ?: System.currentTimeMillis(), "last seen alive")
            }
            record("boot", detail = "bootCount=$bootCount")
        }
        Unit
    }

    /** From the shutdown broadcast: must be synchronous, the process may not get another chance. */
    fun markCleanShutdown(atMs: Long = System.currentTimeMillis()) {
        runCatching { prefs.edit().putLong(KEY_CLEAN_SHUTDOWN_AT, atMs).commit() }
    }

    private fun load(): List<TamperEvent> =
        prefs.getString(KEY_QUEUE, null)?.let { json.decodeFromString(serializer, it) } ?: emptyList()

    private fun save(events: List<TamperEvent>) {
        prefs.edit().putString(KEY_QUEUE, json.encodeToString(serializer, events)).commit()
    }

    private companion object {
        val LOCK = Any()
        const val FILE = "tamper_log"
        const val KEY_QUEUE = "queue"
        const val KEY_BOOT_COUNT = "bootCount"
        const val KEY_CLEAN_SHUTDOWN_AT = "cleanShutdownAt"
        /** Bounded: a unit offline for months must not grow without limit. Oldest go first. */
        const val MAX_QUEUED = 200
    }
}
