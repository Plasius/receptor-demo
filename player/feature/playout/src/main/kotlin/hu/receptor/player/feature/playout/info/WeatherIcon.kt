package hu.receptor.player.feature.playout.info

import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF

/**
 * Weather icons keyed by OpenWeather icon code (`01d`…`50n`), drawn in code.
 *
 * Drawn rather than shipped as image files: crisp at any panel resolution, a few hundred
 * lines instead of eighteen assets, and no third-party icon licence to track on public
 * screens. The mapping is pure, so every code can be tested without a canvas.
 */
object WeatherIcon {

    enum class Glyph { CLEAR_DAY, CLEAR_NIGHT, FEW_CLOUDS_DAY, FEW_CLOUDS_NIGHT, CLOUD, CLOUDS, SHOWERS, RAIN_DAY, RAIN_NIGHT, THUNDER, SNOW, MIST }

    /** Unknown codes draw a plain cloud: wrong-ish weather beats an empty square. */
    fun glyphFor(code: String): Glyph {
        val night = code.endsWith("n")
        return when (code.take(2)) {
            "01" -> if (night) Glyph.CLEAR_NIGHT else Glyph.CLEAR_DAY
            "02" -> if (night) Glyph.FEW_CLOUDS_NIGHT else Glyph.FEW_CLOUDS_DAY
            "03" -> Glyph.CLOUD
            "04" -> Glyph.CLOUDS
            "09" -> Glyph.SHOWERS
            "10" -> if (night) Glyph.RAIN_NIGHT else Glyph.RAIN_DAY
            "11" -> Glyph.THUNDER
            "13" -> Glyph.SNOW
            "50" -> Glyph.MIST
            else -> Glyph.CLOUD
        }
    }

    private const val SUN = 0xFFFBBF24.toInt()
    private const val MOON = 0xFFE2E8F0.toInt()
    private const val CLOUD_LIGHT = 0xFFCBD5E1.toInt()
    private const val CLOUD_DARK = 0xFF94A3B8.toInt()
    private const val RAIN = 0xFF7DD3FC.toInt()
    private const val BOLT = 0xFFFCD34D.toInt()
    private const val SNOWFLAKE = 0xFFF8FAFC.toInt()

    // Lazy so the pure glyph mapping can be tested on the JVM, where Paint is a stub.
    private val paint by lazy { Paint(Paint.ANTI_ALIAS_FLAG) }

    /** Draws [code]'s icon in the square at ([left], [top]) of side [size]. */
    fun draw(canvas: Canvas, code: String, left: Float, top: Float, size: Float) {
        val s = size
        when (glyphFor(code)) {
            Glyph.CLEAR_DAY -> sun(canvas, left + s * 0.5f, top + s * 0.5f, s * 0.22f)
            Glyph.CLEAR_NIGHT -> moon(canvas, left + s * 0.5f, top + s * 0.5f, s * 0.3f)
            Glyph.FEW_CLOUDS_DAY -> {
                sun(canvas, left + s * 0.36f, top + s * 0.36f, s * 0.16f)
                cloud(canvas, left + s * 0.18f, top + s * 0.42f, s * 0.74f, CLOUD_LIGHT)
            }
            Glyph.FEW_CLOUDS_NIGHT -> {
                moon(canvas, left + s * 0.38f, top + s * 0.36f, s * 0.2f)
                cloud(canvas, left + s * 0.18f, top + s * 0.42f, s * 0.74f, CLOUD_LIGHT)
            }
            Glyph.CLOUD -> cloud(canvas, left + s * 0.1f, top + s * 0.25f, s * 0.8f, CLOUD_LIGHT)
            Glyph.CLOUDS -> {
                cloud(canvas, left + s * 0.28f, top + s * 0.12f, s * 0.64f, CLOUD_DARK)
                cloud(canvas, left + s * 0.06f, top + s * 0.32f, s * 0.78f, CLOUD_LIGHT)
            }
            Glyph.SHOWERS -> {
                cloud(canvas, left + s * 0.1f, top + s * 0.12f, s * 0.8f, CLOUD_DARK)
                rain(canvas, left, top, s, drops = 4)
            }
            Glyph.RAIN_DAY -> {
                sun(canvas, left + s * 0.68f, top + s * 0.26f, s * 0.13f)
                cloud(canvas, left + s * 0.1f, top + s * 0.14f, s * 0.76f, CLOUD_LIGHT)
                rain(canvas, left, top, s, drops = 3)
            }
            Glyph.RAIN_NIGHT -> {
                moon(canvas, left + s * 0.68f, top + s * 0.26f, s * 0.15f)
                cloud(canvas, left + s * 0.1f, top + s * 0.14f, s * 0.76f, CLOUD_LIGHT)
                rain(canvas, left, top, s, drops = 3)
            }
            Glyph.THUNDER -> {
                cloud(canvas, left + s * 0.1f, top + s * 0.1f, s * 0.8f, CLOUD_DARK)
                bolt(canvas, left, top, s)
            }
            Glyph.SNOW -> {
                cloud(canvas, left + s * 0.1f, top + s * 0.1f, s * 0.8f, CLOUD_LIGHT)
                snow(canvas, left, top, s)
            }
            Glyph.MIST -> mist(canvas, left, top, s)
        }
    }

    private fun sun(canvas: Canvas, cx: Float, cy: Float, r: Float) {
        paint.style = Paint.Style.FILL
        paint.color = SUN
        canvas.drawCircle(cx, cy, r, paint)
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = r * 0.28f
        paint.strokeCap = Paint.Cap.ROUND
        for (i in 0 until 8) {
            val a = Math.toRadians(i * 45.0)
            val c = Math.cos(a).toFloat()
            val sn = Math.sin(a).toFloat()
            canvas.drawLine(cx + c * r * 1.45f, cy + sn * r * 1.45f, cx + c * r * 1.95f, cy + sn * r * 1.95f, paint)
        }
    }

    private fun moon(canvas: Canvas, cx: Float, cy: Float, r: Float) {
        val disc = Path().apply { addCircle(cx, cy, r, Path.Direction.CW) }
        val bite = Path().apply { addCircle(cx + r * 0.55f, cy - r * 0.35f, r * 0.85f, Path.Direction.CW) }
        disc.op(bite, Path.Op.DIFFERENCE)
        paint.style = Paint.Style.FILL
        paint.color = MOON
        canvas.drawPath(disc, paint)
    }

    /** A cloud whose bounding box starts at ([left], [top]) and is [w] wide. */
    private fun cloud(canvas: Canvas, left: Float, top: Float, w: Float, color: Int) {
        val h = w * 0.55f
        val path = Path().apply {
            addCircle(left + w * 0.30f, top + h * 0.62f, h * 0.38f, Path.Direction.CW)
            addCircle(left + w * 0.55f, top + h * 0.42f, h * 0.42f, Path.Direction.CW)
            addCircle(left + w * 0.76f, top + h * 0.64f, h * 0.32f, Path.Direction.CW)
            addRoundRect(RectF(left + w * 0.12f, top + h * 0.6f, left + w * 0.92f, top + h), h * 0.2f, h * 0.2f, Path.Direction.CW)
        }
        paint.style = Paint.Style.FILL
        paint.color = color
        canvas.drawPath(path, paint)
    }

    private fun rain(canvas: Canvas, left: Float, top: Float, s: Float, drops: Int) {
        paint.style = Paint.Style.STROKE
        paint.color = RAIN
        paint.strokeWidth = s * 0.05f
        paint.strokeCap = Paint.Cap.ROUND
        val start = left + s * 0.3f
        val step = s * 0.4f / (drops - 1).coerceAtLeast(1)
        for (i in 0 until drops) {
            val x = start + i * step
            canvas.drawLine(x, top + s * 0.62f, x - s * 0.06f, top + s * 0.82f, paint)
        }
    }

    private fun bolt(canvas: Canvas, left: Float, top: Float, s: Float) {
        val path = Path().apply {
            moveTo(left + s * 0.54f, top + s * 0.50f)
            lineTo(left + s * 0.40f, top + s * 0.72f)
            lineTo(left + s * 0.50f, top + s * 0.72f)
            lineTo(left + s * 0.42f, top + s * 0.92f)
            lineTo(left + s * 0.64f, top + s * 0.64f)
            lineTo(left + s * 0.53f, top + s * 0.64f)
            lineTo(left + s * 0.62f, top + s * 0.50f)
            close()
        }
        paint.style = Paint.Style.FILL
        paint.color = BOLT
        canvas.drawPath(path, paint)
    }

    private fun snow(canvas: Canvas, left: Float, top: Float, s: Float) {
        paint.style = Paint.Style.FILL
        paint.color = SNOWFLAKE
        listOf(0.32f to 0.70f, 0.50f to 0.80f, 0.68f to 0.70f, 0.41f to 0.90f, 0.59f to 0.90f)
            .forEach { (x, y) -> canvas.drawCircle(left + s * x, top + s * y, s * 0.04f, paint) }
    }

    private fun mist(canvas: Canvas, left: Float, top: Float, s: Float) {
        paint.style = Paint.Style.STROKE
        paint.color = CLOUD_LIGHT
        paint.strokeWidth = s * 0.07f
        paint.strokeCap = Paint.Cap.ROUND
        listOf(0.32f to 0.15f, 0.5f to 0.08f, 0.68f to 0.2f).forEach { (y, inset) ->
            canvas.drawLine(left + s * inset, top + s * y, left + s * (1 - inset), top + s * y, paint)
        }
    }
}
