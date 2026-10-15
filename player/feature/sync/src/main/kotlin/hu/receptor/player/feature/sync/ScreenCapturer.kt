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

/**
 * Where each frame of a filmstrip goes: [columns] × [rows] frames of [frameWidth] ×
 * [frameHeight], separated by [gap] pixels, in a [width] × [height] image.
 */
data class FilmstripLayout(
    val columns: Int,
    val rows: Int,
    val frameWidth: Int,
    val frameHeight: Int,
    val gap: Int,
) {
    val width: Int get() = columns * frameWidth + (columns - 1) * gap
    val height: Int get() = rows * frameHeight + (rows - 1) * gap

    /** Top-left corner of frame [index], filled left to right, then top to bottom. */
    fun origin(index: Int): Pair<Int, Int> =
        (index % columns) * (frameWidth + gap) to (index / columns) * (frameHeight + gap)
}

/**
 * Arranges [frames] screen-shaped frames inside the requested box so each is as large as
 * possible: a portrait screen in a landscape box comes out as a row, a landscape screen in a
 * landscape box as a grid. Only arrangements that use every cell are considered.
 */
fun filmstripLayout(
    srcWidth: Int,
    srcHeight: Int,
    frames: Int,
    maxWidth: Int,
    maxHeight: Int,
    gap: Int = 2,
): FilmstripLayout {
    val n = maxOf(1, frames)
    return (1..n).filter { n % it == 0 }
        .map { columns ->
            val rows = n / columns
            val cellWidth = maxOf(1, (maxWidth - (columns - 1) * gap) / columns)
            val cellHeight = maxOf(1, (maxHeight - (rows - 1) * gap) / rows)
            val (w, h) = fitInside(srcWidth, srcHeight, cellWidth, cellHeight)
            FilmstripLayout(columns, rows, w, h, gap)
        }
        .maxBy { it.frameWidth.toLong() * it.frameHeight }
}
