package hu.receptor.player.provisioning

/**
 * Decides when an offline unit should explicitly ask to join one of its provisioned networks.
 *
 * Why this exists: some firmware (seen on the vivo, Android 14) stops auto-joining a saved
 * network after a single failed attempt — "never internet access before network. Skip" —
 * and never tries it again. An explicit connect bypasses that rule. On site that failure is
 * easy to hit: the unit must auto-join the site Wi-Fi when the technician's hotspot goes off,
 * and one rejected association would leave a screen offline until someone visits.
 *
 * Deliberately conservative: it waits [graceMs] after going offline so the platform's own
 * auto-join gets the first chance, then asks for one network per [retryMs], round-robin, and
 * does nothing at all while the unit has any network — Ethernet included.
 */
class WifiKeeperPolicy(
    private val graceMs: Long = 2 * 60_000L,
    private val retryMs: Long = 2 * 60_000L,
) {
    private var offlineSince: Long? = null
    private var lastAttemptAt: Long? = null
    private var next = 0

    /** The SSID to ask for now, or null to leave the platform alone. */
    fun onTick(nowMs: Long, online: Boolean, candidates: List<String>): String? {
        if (online) {
            offlineSince = null
            lastAttemptAt = null
            return null
        }
        val since = offlineSince ?: nowMs.also { offlineSince = it }
        if (nowMs - since < graceMs || candidates.isEmpty()) return null
        lastAttemptAt?.let { if (nowMs - it < retryMs) return null }
        lastAttemptAt = nowMs
        return candidates.sorted()[next++ % candidates.size]
    }
}
