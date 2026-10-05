package hu.receptor.player.feature.sync

/**
 * Captures what is on the glass. Implemented in `:app`, which owns the render planes.
 *
 * Returns the encoded JPEG, or null when this device could not produce one. Null is a normal
 * answer, not an error: a screen between videos, a surface not yet created, a copy the SoC
 * refused. The caller logs it and moves on — a screenshot is never worth disturbing playout.
 */
fun interface ScreenCapturer {

    /**
     * @param maxWidth,maxHeight bounding box; the implementation keeps the screen's aspect
     *   ratio inside it, because the fleet's screens are portrait and most requests are not.
     * @param quality JPEG quality, 1..100.
     */
    suspend fun captureJpeg(maxWidth: Int, maxHeight: Int, quality: Int): ByteArray?
}

/** Fits [srcWidth] × [srcHeight] inside the box, keeping its aspect ratio. */
fun fitInside(srcWidth: Int, srcHeight: Int, maxWidth: Int, maxHeight: Int): Pair<Int, Int> {
    if (srcWidth <= 0 || srcHeight <= 0) return maxWidth to maxHeight
    val scale = minOf(maxWidth.toDouble() / srcWidth, maxHeight.toDouble() / srcHeight)
    // Never upscale: a 4K panel asked for at 1920 wide gives 1920; a tiny source stays tiny
    // rather than being blown up into a blurry lie about the screen's resolution.
    val applied = minOf(scale, 1.0)
    return maxOf(1, (srcWidth * applied).toInt()) to maxOf(1, (srcHeight * applied).toInt())
}
