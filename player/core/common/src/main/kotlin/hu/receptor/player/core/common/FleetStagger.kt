package hu.receptor.player.core.common

/**
 * A stable per-device phase offset, derived from the device id.
 *
 * Used to spread the fleet's polls, play-log uploads and post-change downloads across their
 * respective windows. Stable across reboots on purpose: a random offset chosen at startup
 * would re-synchronise the fleet after any event that restarted them all at once, which is
 * precisely the case that matters.
 *
 * Also the self-updater's rollout cohort (D40): a unit's bucket is `offsetMs(id, 100)`, so a
 * release widened from 10% to 50% keeps every unit that already had it.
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
