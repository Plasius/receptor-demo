package hu.receptor.player.screenshot

import hu.receptor.player.feature.sync.ScreenCapturer

/**
 * The handover point between the sync loops and the screen, like PlayoutController.
 *
 * The Activity owns the render planes and is recreated on a display change; the service owns
 * the heartbeat that carries screenshot commands and outlives it. Rather than binding them,
 * the Activity publishes whatever can currently be captured, and a command that arrives while
 * nothing is published is simply not answered — the server keeps asking for five minutes.
 */
object ScreenCapture {

    @Volatile
    var current: ScreenCapturer? = null

    /** Handed to the sync side once, at service start; it resolves the target per capture. */
    val source = ScreenCapturer { maxWidth, maxHeight, quality ->
        current?.captureJpeg(maxWidth, maxHeight, quality)
    }
}
