package hu.receptor.player.provisioning

/**
 * Escalating recovery for a unit that cannot reach the server (operator decision, 2026-10-30).
 *
 * Judged by the last successful heartbeat, not by "has a network": a unit still associated
 * with a router whose internet is gone, or with a stale DHCP lease, or on a wedged Ethernet
 * link, has a network and is still offline — the [WifiKeeper] never sees those.
 *
 *  - [RECONNECT_WIFI_AFTER_MS] unreachable: Wi-Fi disconnect and reconnect once per outage,
 *    which clears a stuck association. Not a radio off/on: one failed "on" could leave a unit
 *    offline for good, and the reboot below resets the chip anyway.
 *  - [REBOOT_AFTER_MS] unreachable: reboot the unit — the only fix for a wedged Ethernet link
 *    or network stack. At most once per [REBOOT_EVERY_MS]: when the site's internet itself is
 *    down a reboot cannot help, and playout carries on offline between attempts.
 */
class ConnectionWatchdogPolicy {

    enum class Action { NONE, RECONNECT_WIFI, REBOOT }

    private var reconnectedForOutageStartingAt: Long? = null

    /**
     * @param unreachableSinceMs when the server was last reached (or the service started, if it
     *   never was since); null when the unit is not expected to reach it (not registered).
     * @param lastSelfRebootAtMs wall time of this watchdog's previous reboot, persisted.
     */
    fun onTick(nowMs: Long, unreachableSinceMs: Long?, lastSelfRebootAtMs: Long?, uptimeMs: Long): Action {
        if (unreachableSinceMs == null) return Action.NONE
        val down = nowMs - unreachableSinceMs
        if (down >= REBOOT_AFTER_MS && uptimeMs >= REBOOT_AFTER_MS &&
            (lastSelfRebootAtMs == null || nowMs - lastSelfRebootAtMs !in 0 until REBOOT_EVERY_MS)
        ) return Action.REBOOT
        if (down >= RECONNECT_WIFI_AFTER_MS && reconnectedForOutageStartingAt != unreachableSinceMs) {
            reconnectedForOutageStartingAt = unreachableSinceMs
            return Action.RECONNECT_WIFI
        }
        return Action.NONE
    }

    companion object {
        const val RECONNECT_WIFI_AFTER_MS = 10 * 60_000L
        const val REBOOT_AFTER_MS = 30 * 60_000L
        const val REBOOT_EVERY_MS = 3 * 60 * 60_000L
    }
}
