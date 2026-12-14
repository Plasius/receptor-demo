package hu.receptor.player.watchdog

/**
 * How often frozen video may reboot a unit (D55).
 *
 * A reboot does not always clear a stall: on DEMO-07-3 (2026-10-31) the first two did not and
 * the third did, and a flat 3-hour cap left the screen failing for most of a morning. So the
 * first few reboots come [SHORT_GAP_MS] apart. After [SHORT_REBOOTS] in a row the gap goes back
 * to [LONG_GAP_MS], because a stall that many reboots did not clear must not become a reboot
 * loop. A quiet [RESET_AFTER_MS] starts the count again.
 */
object StallRebootPolicy {

    /** @param streak reboots so far in this run of stalls. */
    fun allows(nowMs: Long, lastRebootAtMs: Long?, streak: Int): Boolean {
        if (lastRebootAtMs == null) return true
        val gap = if (streak < SHORT_REBOOTS) SHORT_GAP_MS else LONG_GAP_MS
        // A last reboot "in the future" means the clock moved; it must not block recovery.
        return nowMs - lastRebootAtMs !in 0 until gap
    }

    /** The streak to store when a reboot goes ahead now. */
    fun nextStreak(nowMs: Long, lastRebootAtMs: Long?, streak: Int): Int =
        if (lastRebootAtMs == null || nowMs - lastRebootAtMs !in 0 until RESET_AFTER_MS) 1 else streak + 1

    const val SHORT_REBOOTS = 4
    const val SHORT_GAP_MS = 30 * 60_000L
    const val LONG_GAP_MS = 3 * 60 * 60_000L
    const val RESET_AFTER_MS = 6 * 60 * 60_000L
}
