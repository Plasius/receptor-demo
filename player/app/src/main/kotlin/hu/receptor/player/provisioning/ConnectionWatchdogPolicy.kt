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
 *  - [REBOOT_AFTER_MS] with no network at all on the unit: reboot, the fix for a stuck Wi-Fi
 *    chip or network stack. At most once per [REBOOT_EVERY_MS]. A unit that still has its network
 *    (Wi-Fi associated, Ethernet up) is never rebooted: the router or its line is at fault, a
 *    reboot cannot help, and it costs two minutes of black on a screen still playing (operator
 *    decision 2026-12-09, after DEMO-02-3's mobile router dropped its uplink for hours with the
 *    unit associated, and the watchdog rebooted it three times). The trade: a wedged Ethernet link
 *    that still reports "up" is no longer rebooted.
 */
class ConnectionWatchdogPolicy {

    enum class Action { NONE, RECONNECT_WIFI, REBOOT }

    private var reconnectedForOutageStartingAt: Long? = null
    private var noNetworkSinceMs: Long? = null

    /**
     * @param unreachableSinceMs when the server was last reached (or the service started, if it
     *   never was since); null when the unit is not expected to reach it (not registered).
     * @param lastSelfRebootAtMs wall time of this watchdog's previous reboot, persisted.
     * @param hasNetwork whether Android has any network on the unit now.
     */
    fun onTick(nowMs: Long, unreachableSinceMs: Long?, lastSelfRebootAtMs: Long?, uptimeMs: Long, hasNetwork: Boolean): Action {
        noNetworkSinceMs = if (hasNetwork) null else noNetworkSinceMs ?: nowMs
        if (unreachableSinceMs == null) return Action.NONE
        val down = nowMs - unreachableSinceMs
        val noNetworkFor = noNetworkSinceMs?.let { nowMs - it } ?: 0L
        if (down >= REBOOT_AFTER_MS && noNetworkFor >= REBOOT_AFTER_MS && uptimeMs >= REBOOT_AFTER_MS &&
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
        const val REBOOT_EVERY_MS = 6 * 60 * 60_000L
    }
}
