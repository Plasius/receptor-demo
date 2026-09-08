package hu.receptor.player.playout

import android.content.Context
import android.hardware.display.DisplayManager
import android.os.Handler
import android.os.Looper
import android.view.Display
import hu.receptor.player.core.common.PlayerLog

/**
 * Decides which screen the loop plays on, and notices when that changes.
 *
 * An attached signage monitor always wins over the device's own screen. On the fleet's real
 * hardware there is never a choice to make — the 55DM66D's panel *is* display 0 — so this is
 * inert there and matters only for a phone or tablet driving an external monitor.
 *
 * Hot-plug is handled rather than sampled once. A cable knocked loose and reseated is a
 * routine event at an installation, and a player that kept rendering to a display nobody can
 * see would look identical to a dead one.
 */
class DisplayRouter(
    context: Context,
    private val log: PlayerLog,
    private val onTargetChanged: (Display?) -> Unit,
) {

    private val manager =
        context.getSystemService(Context.DISPLAY_SERVICE) as DisplayManager
    private val handler = Handler(Looper.getMainLooper())

    /** The external display currently in use, or null when playing on the device's own screen. */
    var target: Display? = null
        private set

    private val listener = object : DisplayManager.DisplayListener {
        override fun onDisplayAdded(displayId: Int) = reevaluate("display $displayId added")
        override fun onDisplayRemoved(displayId: Int) = reevaluate("display $displayId removed")
        override fun onDisplayChanged(displayId: Int) = reevaluate("display $displayId changed")
    }

    fun start() {
        manager.registerDisplayListener(listener, handler)
        // `force`, because the initial decision is usually "no external display" — which
        // is not a *change* from the starting state, so a change-only callback would never
        // fire and playout would never be built at all. That is the common case on every
        // unit in the fleet, so getting it wrong means nothing ever plays.
        reevaluate("initial", force = true)
    }

    fun stop() {
        runCatching { manager.unregisterDisplayListener(listener) }
    }

    /** The best external display, or null if there is none. */
    private fun bestExternal(): Display? =
        manager.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION)
            .filter { it.isValid && it.displayId != Display.DEFAULT_DISPLAY }
            // Largest first: with several attached, the signage panel is almost certainly
            // the biggest thing plugged in.
            .maxByOrNull {
                val size = android.graphics.Point().also { p -> @Suppress("DEPRECATION") it.getRealSize(p) }
                size.x.toLong() * size.y
            }

    private fun reevaluate(reason: String, force: Boolean = false) {
        val next = bestExternal()
        if (!force && next?.displayId == target?.displayId) return

        log.i(
            TAG,
            "Playout display changed ($reason): " +
                (next?.let { "external ${it.displayId} ${it.name}" } ?: "device's own screen"),
        )
        target = next
        onTargetChanged(next)
    }

    private companion object { const val TAG = "DisplayRouter" }
}
