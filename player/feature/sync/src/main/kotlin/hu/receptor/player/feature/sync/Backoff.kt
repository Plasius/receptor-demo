package hu.receptor.player.feature.sync

import kotlin.math.min
import kotlin.random.Random

/**
 * Exponential backoff with jitter, for a fleet of 25 boxes behind one 2.4 GHz AP.
 *
 * The jitter is not decoration. Without it, an outage that takes every device offline
 * together brings them all back in lockstep, and they retry in a synchronised thundering
 * herd on a link that is already the deployment's tightest constraint.
 */
class Backoff(
    private val baseMs: Long = 5_000,
    private val maxMs: Long = 30 * 60_000,
    private val random: Random = Random.Default,
) {
    var attempt: Int = 0
        private set

    fun reset() { attempt = 0 }

    fun nextDelayMs(): Long {
        val exponential = min(maxMs, baseMs shl min(attempt, 20))
        attempt++
        // Full jitter: uniform in [half, full]. Keeps a floor so retries stay meaningful
        // while still spreading the fleet across the window.
        val half = exponential / 2
        return half + random.nextLong(half + 1)
    }
}

/**
 * A stable per-device phase offset, derived from the device id.
 *
 * Used to spread the fleet's polls, play-log uploads and post-change downloads across their
 * respective windows. Stable across reboots on purpose: a random offset chosen at startup
 * would re-synchronise the fleet after any event that restarted them all at once, which is
 * precisely the case that matters.
 */
object FleetStagger {
    fun offsetMs(deviceId: String?, windowMs: Long): Long {
        if (deviceId.isNullOrEmpty() || windowMs <= 0) return 0
        var hash = 0x811C9DC5L
        for (c in deviceId) {
            hash = (hash xor c.code.toLong()) * 0x01000193L and 0xFFFFFFFFL
        }
        return hash % windowMs
    }
}
