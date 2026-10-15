package hu.receptor.player.screenshot

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
import android.view.SurfaceView
import android.view.View
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.feature.sync.ScreenCapturer
import hu.receptor.player.feature.sync.fitInside
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.ByteArrayOutputStream
import kotlin.coroutines.resume

/**
 * Captures the render planes as the operator sees them.
 *
 * Video is on a [SurfaceView] — a separate layer the window's own canvas knows nothing about
 * — so this is two steps rather than one: PixelCopy the video layer into a bitmap sized to
 * the request, then draw the visible planes above it onto the same bitmap. Drawing the whole
 * view tree instead would paint the root's black background straight over the video.
 *
 * Both steps run on the main thread because views are not thread-safe and PixelCopy wants a
 * live surface; only the JPEG encode, the expensive part, moves off it. A capture that fails
 * returns null: on a screen between videos, or before the surface exists, the honest answer
 * is the overlays on black, and anything worse is not worth a frame of playout.
 */
class SurfaceScreenCapturer(
    private val videoPlane: SurfaceView,
    /** Planes above the video, in z-order. Only the visible ones are drawn. */
    private val overlays: List<View>,
    /**
     * Planes that fully cover the video when shown — black, image, info. When one is up, the
     * video layer is not on the glass, and copying it anyway can return a stale or garbage
     * frame (green on the demo panel) that the overlay does not fully hide in the bitmap.
     */
    private val opaque: List<View> = emptyList(),
    private val log: PlayerLog = PlayerLog.NoOp,
) : ScreenCapturer {

    override suspend fun captureJpeg(maxWidth: Int, maxHeight: Int, quality: Int): ByteArray? {
        val bitmap = withContext(Dispatchers.Main) { compose(maxWidth, maxHeight) } ?: return null
        return withContext(Dispatchers.Default) {
            try {
                ByteArrayOutputStream(DEFAULT_BUFFER).use { out ->
                    bitmap.compress(Bitmap.CompressFormat.JPEG, quality, out)
                    out.toByteArray()
                }
            } finally {
                bitmap.recycle()
            }
        }
    }

    private suspend fun compose(maxWidth: Int, maxHeight: Int): Bitmap? {
        val srcWidth = videoPlane.width
        val srcHeight = videoPlane.height
        if (srcWidth <= 0 || srcHeight <= 0) {
            log.w(TAG, "No laid-out video plane to capture")
            return null
        }
        val (width, height) = fitInside(srcWidth, srcHeight, maxWidth, maxHeight)
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)

        // Black first: a failed or partial copy then reads as a dark screen rather than as
        // whatever was last in the buffer.
        Canvas(bitmap).drawColor(Color.BLACK)
        val covered = opaque.any { it.isShown && it.alpha >= 1f }
        if (!covered && !copyVideoInto(bitmap)) {
            // Expected between videos, while the surface is being recreated, or with the
            // panel asleep. The overlays still go on, and the operator still learns
            // something: the house creative, the status line, or a black screen.
            log.i(TAG, "No video layer in this capture")
        }
        drawOverlays(Canvas(bitmap), width.toFloat() / srcWidth, height.toFloat() / srcHeight)
        return bitmap
    }

    private suspend fun copyVideoInto(bitmap: Bitmap): Boolean {
        if (!videoPlane.holder.surface.isValid) return false
        val result = withTimeoutOrNull(COPY_TIMEOUT_MS) {
            suspendCancellableCoroutine { continuation ->
                try {
                    PixelCopy.request(
                        videoPlane,
                        bitmap,
                        { status -> continuation.resume(status) },
                        Handler(Looper.getMainLooper()),
                    )
                } catch (e: IllegalArgumentException) {
                    // Surface destroyed between the validity check and the request.
                    continuation.resume(PixelCopy.ERROR_SOURCE_INVALID)
                }
            }
        }
        return result == PixelCopy.SUCCESS
    }

    private fun drawOverlays(canvas: Canvas, scaleX: Float, scaleY: Float) {
        overlays.filter { it.isShown && it.width > 0 && it.alpha > 0f }.forEach { view ->
            val saved = canvas.save()
            canvas.scale(scaleX, scaleY)
            canvas.translate(view.left.toFloat(), view.top.toFloat())
            runCatching { view.draw(canvas) }
                .onFailure { log.w(TAG, "Could not draw overlay in capture", it) }
            canvas.restoreToCount(saved)
        }
    }

    private companion object {
        const val TAG = "ScreenCapture"
        const val COPY_TIMEOUT_MS = 2_000L
        const val DEFAULT_BUFFER = 64 * 1024
    }
}
