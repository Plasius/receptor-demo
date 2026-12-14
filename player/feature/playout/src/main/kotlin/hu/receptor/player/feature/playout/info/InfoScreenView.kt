package hu.receptor.player.feature.playout.info

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.util.AttributeSet
import android.view.View
import hu.receptor.player.core.model.info.InfoConfig
import hu.receptor.player.core.model.info.InfoFeed

/**
 * The info-screen plane, next to the video and image planes (spec §6a).
 *
 * A plain view drawing on its own canvas: no WebView, so no browser engine to keep alive for
 * weeks on a quad A55, and no network access from the screen itself — everything it shows
 * arrives through [feed], which the service keeps current.
 *
 * Redraws when the feed changes and on each minute boundary while visible, for the clock.
 */
class InfoScreenView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
) : View(context, attrs) {

    /** The player's own clock. Server-corrected in production, so every screen agrees. */
    var clock: () -> Long = { System.currentTimeMillis() }

    var feed: InfoFeed? = null
        set(value) {
            field = value
            invalidate()
        }

    private val renderer = InfoRenderer()
    private var config: InfoConfig? = null
    private var qrUrl: String? = null
    private var qrBitmap: Bitmap? = null

    private val minuteTick = Runnable {
        invalidate()
        scheduleMinuteTick()
    }

    /** Called at the slot boundary. O(1) except the first time a QR URL is seen. */
    fun show(config: InfoConfig) {
        this.config = config
        val url = config.qr?.url
        if (url != qrUrl) {
            qrUrl = url
            // Generated once per URL — a single short URL, a few milliseconds — and cached.
            qrBitmap = url?.let(QrCodes::bitmap)
        }
        invalidate()
        scheduleMinuteTick()
    }

    private fun scheduleMinuteTick() {
        removeCallbacks(minuteTick)
        if (visibility != VISIBLE) return
        val now = clock()
        postDelayed(minuteTick, MINUTE_MS - Math.floorMod(now, MINUTE_MS) + 50)
    }

    override fun onVisibilityChanged(changedView: View, visibility: Int) {
        super.onVisibilityChanged(changedView, visibility)
        if (isShown) scheduleMinuteTick() else removeCallbacks(minuteTick)
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(minuteTick)
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        val current = config ?: return
        renderer.draw(canvas, width, height, current, feed, clock(), qrBitmap)
    }

    private companion object {
        const val MINUTE_MS = 60_000L
    }
}
