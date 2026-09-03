package hu.receptor.player.feature.playout

import hu.receptor.player.core.model.LoopFingerprint

/**
 * Remembers where a loop's phase began, across engine instances.
 *
 * The engine lives with the Activity, because the Activity owns the render planes — but the
 * Activity can be recreated, and a fresh engine anchoring at "now" restarts the loop from
 * slot 0.
 *
 * Observed at boot on a real device: two engine activations 8.5 seconds apart, the second
 * restarting the cycle. Once is survivable. Repeatedly would mean the later slots of the
 * loop never play at all — a booking silently receiving no delivery while the screen looks
 * perfectly healthy, which is the worst shape a bug can take here.
 *
 * Holding the anchor outside the engine makes loop phase a property of the *device*, not of
 * whichever Activity instance happens to be alive.
 */
interface LoopAnchorStore {

    /**
     * The elapsed-time origin for [fingerprint], creating one at [ifAbsentElapsedMs] if this
     * loop has not been anchored yet.
     */
    fun anchorFor(fingerprint: LoopFingerprint, ifAbsentElapsedMs: Long): Long

    /** Drops any stored anchor, so the next activation starts a fresh phase. */
    fun clear()

    companion object {
        /** Anchors every activation at the supplied time — the pre-existing behaviour. */
        val Ephemeral: LoopAnchorStore = object : LoopAnchorStore {
            override fun anchorFor(fingerprint: LoopFingerprint, ifAbsentElapsedMs: Long) =
                ifAbsentElapsedMs
            override fun clear() = Unit
        }
    }
}
