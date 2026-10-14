package hu.receptor.player.kiosk

/** Percent of the panel's own volume range, to the stream index Android wants. */
object AudioLevel {
    fun index(percent: Int, max: Int): Int =
        if (max <= 0) 0 else ((percent.coerceIn(0, 100) * max + 50) / 100).coerceIn(0, max)
}
