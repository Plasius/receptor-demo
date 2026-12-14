package hu.receptor.player.watchdog

import android.content.Context
import android.content.SharedPreferences

/**
 * A heartbeat the service writes and the external watchdogs read.
 *
 * Deliberately a file rather than a binding or a static: the whole point is that the checker
 * may run in a **different process state** from the service — or after the service has died
 * — so it cannot rely on shared memory to tell it anything.
 */
class ServiceLiveness(context: Context) {

    // The context as given — never applicationContext, which leaves device-protected storage (D39).
    private val prefs: SharedPreferences =
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun markAlive(atMs: Long) {
        prefs.edit().putLong(KEY_LAST_ALIVE, atMs).apply()
    }

    fun lastAliveMs(): Long = prefs.getLong(KEY_LAST_ALIVE, 0)

    /**
     * Stale means "the service has not reported in for longer than it plausibly could while
     * healthy". Generous, because restarting a working service costs a few seconds of black
     * for nothing.
     */
    fun isStale(nowMs: Long, toleranceMs: Long = DEFAULT_TOLERANCE_MS): Boolean {
        val last = lastAliveMs()
        // Never reported: either a fresh install or a service that has never started. Both
        // want a start, not a restart, and starting an already-running service is harmless.
        if (last == 0L) return true
        return nowMs - last > toleranceMs
    }

    private companion object {
        const val FILE = "service_liveness"
        const val KEY_LAST_ALIVE = "lastAliveMs"
        /** The service marks itself alive every 60s; five missed marks is a real stall. */
        const val DEFAULT_TOLERANCE_MS = 5 * 60_000L
    }
}
