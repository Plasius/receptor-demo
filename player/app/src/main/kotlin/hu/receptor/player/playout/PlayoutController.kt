package hu.receptor.player.playout

import hu.receptor.player.core.model.Loop
import hu.receptor.player.core.model.LoopFingerprint
import hu.receptor.player.feature.playout.LoopAnchorStore
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * The handover point between the sync side and the screen.
 *
 * The Activity owns the render planes and can be recreated; the service owns the sync loops
 * and outlives it. Rather than binding them together, the service publishes the loop that is
 * ready to play and the Activity picks it up whenever it exists.
 *
 * This is also what makes "keep playing while offline" fall out for free: the value here is
 * the last loop that fully downloaded, and nothing on the sync side can take it away.
 */
object PlayoutController : LoopAnchorStore {

    private val _readyLoop = MutableStateFlow<Loop?>(null)
    val readyLoop: StateFlow<Loop?> = _readyLoop.asStateFlow()

    fun publish(loop: Loop) {
        _readyLoop.value = loop
    }

    // ---- loop phase ---------------------------------------------------------------

    private var anchoredFingerprint: String? = null
    private var anchoredElapsedMs: Long = 0

    /**
     * Loop phase belongs to the device, not to whichever Activity instance is alive.
     *
     * The engine is built in the Activity because the Activity owns the render planes, so a
     * recreation would otherwise re-anchor the loop at "now" and restart it at slot 0.
     */
    @Synchronized
    override fun anchorFor(fingerprint: LoopFingerprint, ifAbsentElapsedMs: Long): Long {
        if (anchoredFingerprint != fingerprint.value) {
            anchoredFingerprint = fingerprint.value
            anchoredElapsedMs = ifAbsentElapsedMs
        }
        return anchoredElapsedMs
    }

    @Synchronized
    override fun clear() {
        anchoredFingerprint = null
    }
}
