package hu.receptor.player.feature.playout.info

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import hu.receptor.player.core.model.info.InfoConfig
import hu.receptor.player.core.model.info.InfoFeed
import hu.receptor.player.core.model.info.InfoLayout
import hu.receptor.player.core.model.info.InfoPanel
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Draws the `budapest-info` template (spec §6a).
 *
 * The visual reference is Receptor's own preview (Médiatár › info screen › Megtekintés,
 * `src/components/info-screen.tsx`). That page sizes everything in percent of the container
 * width, so this does the same — `u` is one percent of the screen's width — and the same
 * screen renders correctly on the phone and on a 2160-pixel-wide 4K panel.
 *
 * Public-interest data goes on top; the QR band goes last, separated and labelled
 * "Hirdetés", because Hungarian advertising law requires commercial content to be
 * distinguishable. The footer credits the data providers, as their licences require.
 */
class InfoRenderer {

    private val text = TextPaint(Paint.ANTI_ALIAS_FLAG)
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val bitmapPaint = Paint().apply { isFilterBitmap = false }

    fun draw(
        canvas: Canvas,
        width: Int,
        height: Int,
        config: InfoConfig,
        feed: InfoFeed?,
        nowMs: Long,
        qr: Bitmap?,
    ) {
        val w = width.toFloat()
        val h = height.toFloat()
        val u = w / 100f
        val pad = 6f * u
        val inner = w - 2 * pad
        canvas.drawColor(BG)

        val panels = InfoLayout.visiblePanels(config, feed)

        // Anchored to the bottom first, so the panels above know how much room they have.
        val qrConfig = config.qr
        val band = if (InfoPanel.QR in panels && qrConfig != null && qr != null) qrBand(qrConfig, qr, w, u) else null
        val bandTop = h - (band?.height ?: 0f)
        val footer = wrapped(footerText(feed), 3f * u, WHITE_40, REGULAR, inner)
        val footerTop = bandTop - pad - footer.height

        var y = pad
        y = line(canvas, config.title.uppercase(HU), pad, y, 4f * u, SKY_300, MEDIUM, 0.3f)
        y += 1f * u
        y = tightLine(canvas, HH_MM.format(Instant.ofEpochMilli(nowMs)), pad, y, 13f * u, WHITE, SEMIBOLD)

        if (InfoPanel.DAY in panels) {
            val day = InfoLayout.dayFor(feed, nowMs)
            y += 2f * u
            y = line(canvas, "${day.label}, ${day.weekday}", pad, y, 5.5f * u, WHITE, MEDIUM)
            if (day.nameDays.isNotEmpty()) {
                y = nameDays(canvas, day.nameDays.take(MAX_NAME_DAYS), pad, y, 4.5f * u)
            }
        }

        for (panel in panels) {
            val top = y + 4f * u
            val room = footerTop - 2f * u - top
            val block = when (panel) {
                InfoPanel.WEATHER -> feed?.weather?.let { weather(it, inner, u) }
                InfoPanel.AIR_QUALITY -> feed?.airQuality?.let { air(it, inner, u) }
                InfoPanel.TRANSIT_ALERTS -> feed?.transitAlerts?.let { transit(it, inner, u, room) }
                InfoPanel.DAY, InfoPanel.QR -> null
            } ?: continue
            // A panel that does not fit is left out rather than drawn over the footer: a
            // clipped block on a public screen looks broken, a missing one does not.
            if (block.height > room) continue
            block.draw(canvas, pad, top)
            y = top + block.height
        }

        footer.drawAt(canvas, pad, footerTop)
        band?.draw?.invoke(canvas, 0f, bandTop)
    }

    // ---- panels -----------------------------------------------------------------------

    private fun weather(weather: InfoFeed.Weather, width: Float, u: Float): Block {
        val p = 4f * u
        val content = width - 2 * p
        val icon = 15f * u
        val gap = 2.5f * u

        val temp = "${weather.tempC.roundToInt()}°"
        val tempSize = 16f * u
        setText(tempSize, WHITE, SEMIBOLD)
        val tempWidth = text.measureText(temp)

        val leftTextWidth = max(tempWidth, content * 0.42f - icon - gap)
        val description = wrapped(
            weather.description.replaceFirstChar { it.titlecase(HU) },
            4.5f * u, WHITE_80, REGULAR, leftTextWidth,
        )
        val leftHeight = max(icon, tempSize) + 1f * u + description.height
        val leftWidth = icon + gap + max(tempWidth, description.width)

        val rightLines = buildList {
            val max = weather.maxC
            val min = weather.minC
            if (max != null && min != null) add("↑ ${max.roundToInt()}° · ↓ ${min.roundToInt()}°")
            weather.feelsLikeC?.let { add("Hőérzet ${it.roundToInt()}°") }
            // One line each: as a pair they wrapped mid-phrase on a 1080-wide panel.
            timeOf(weather.sunrise)?.let { add("Napkelte $it") }
            timeOf(weather.sunset)?.let { add("Napnyugta $it") }
        }
        val right = wrapped(
            rightLines.joinToString("\n"), 4f * u, WHITE_70, REGULAR,
            (content - leftWidth - 3f * u).coerceAtLeast(10f * u), Layout.Alignment.ALIGN_OPPOSITE,
        )

        val height = max(leftHeight, right.height) + 2 * p
        return Block(height) { canvas, x, top ->
            card(canvas, x, top, width, height, u, WHITE_05)
            WeatherIcon.draw(canvas, weather.icon, x + p, top + p + (tempSize - icon) / 2, icon)
            tightLine(canvas, temp, x + p + icon + gap, top + p, tempSize, WHITE, SEMIBOLD)
            description.drawAt(canvas, x + p + icon + gap, top + p + max(icon, tempSize) + 1f * u)
            right.drawAt(canvas, x + width - p - right.layoutWidth, top + p)
        }
    }

    private fun air(air: InfoFeed.AirQuality, width: Float, u: Float): Block {
        val p = 4f * u
        val pillText = "Levegő: ${air.label}"
        val pillSize = 4.5f * u
        setText(pillSize, WHITE, SEMIBOLD)
        val pillWidth = text.measureText(pillText) + 6f * u
        val pillHeight = lineHeight() + 2f * u

        // Non-breaking joins: on the panel the unit broke as "µg/" and "m³" on separate lines.
        val readings = listOfNotNull(
            air.pm25?.let { "PM2.5\u00A0${it.roundToInt()}" },
            air.pm10?.let { "PM10\u00A0${it.roundToInt()}" },
        ).joinToString(" · ").let { if (it.isEmpty()) it else "$it\u00A0µg/\u2060m³" }
        val detail = wrapped(readings, 4f * u, WHITE_70, REGULAR, (width - 2 * p - pillWidth - 3f * u).coerceAtLeast(10f * u))

        val height = max(pillHeight, detail.height) + 2 * p
        return Block(height) { canvas, x, top ->
            card(canvas, x, top, width, height, u, WHITE_05)
            val pillTop = top + (height - pillHeight) / 2
            fill.color = AQI_COLORS.getOrElse(air.index) { AQI_COLORS[0] }
            canvas.drawRoundRect(RectF(x + p, pillTop, x + p + pillWidth, pillTop + pillHeight), pillHeight / 2, pillHeight / 2, fill)
            line(canvas, pillText, x + p + 3f * u, pillTop + 1f * u, pillSize, WHITE, SEMIBOLD)
            detail.drawAt(canvas, x + p + pillWidth + 3f * u, top + (height - detail.height) / 2)
        }
    }

    /**
     * BKK disruptions near the screen. Alerts are added one at a time while they fit, so a
     * busy day shows the first few in full rather than all of them cut off.
     */
    private fun transit(alerts: InfoFeed.TransitAlerts, width: Float, u: Float, room: Float): Block? {
        val p = 4f * u
        val content = width - 2 * p
        setText(4f * u, AMBER_300, SEMIBOLD, 0.2f)
        val titleHeight = lineHeight()

        val drawn = mutableListOf<Pair<AlertLayout, Float>>()
        var height = 2 * p + titleHeight
        for (alert in alerts.alerts) {
            val layout = alertLayout(alert, content, u)
            val needed = 2f * u + layout.height
            if (height + needed > room) break
            drawn += layout to height - p + 2f * u
            height += needed
        }
        if (drawn.isEmpty()) return null

        val total = height
        return Block(total) { canvas, x, top ->
            fill.color = AMBER_10
            val rect = RectF(x, top, x + width, top + total)
            canvas.drawRoundRect(rect, 3f * u, 3f * u, fill)
            stroke.color = AMBER_60
            stroke.strokeWidth = 0.4f * u
            stroke.pathEffect = null
            canvas.drawRoundRect(rect, 3f * u, 3f * u, stroke)
            line(canvas, "⚠ FORGALMI VÁLTOZÁS", x + p, top + p, 4f * u, AMBER_300, SEMIBOLD, 0.2f)
            drawn.forEach { (layout, offset) -> layout.draw(canvas, x + p, top + p + offset) }
        }
    }

    private inner class AlertLayout(val height: Float, val draw: (Canvas, Float, Float) -> Unit)

    private fun alertLayout(alert: InfoFeed.Alert, width: Float, u: Float): AlertLayout {
        val badgeSize = 4f * u
        setText(badgeSize, WHITE, BOLD)
        val badgeHeight = lineHeight() + 0.6f * u
        val gap = 1.5f * u

        // Badges flow onto further rows when a disruption touches many lines.
        data class Badge(val route: InfoFeed.Route, val x: Float, val y: Float, val w: Float)
        val badges = mutableListOf<Badge>()
        var bx = 0f
        var by = 0f
        for (route in alert.routes) {
            setText(badgeSize, WHITE, BOLD)
            val bw = max(10f * u, text.measureText(route.name) + 3f * u)
            if (bx > 0f && bx + bw > width) { bx = 0f; by += badgeHeight + gap }
            badges += Badge(route, bx, by, bw)
            bx += bw + gap
        }
        val badgesHeight = if (badges.isEmpty()) 0f else by + badgeHeight

        val title = wrapped(alert.title.uppercase(HU), 3.5f * u, AMBER_200_80, REGULAR, width, letterSpacing = 0.05f)
        val description = alert.description?.takeIf { it.isNotBlank() }
            ?.let { wrapped(it, 4.2f * u, WHITE, REGULAR, width, spacing = 1.3f) }

        val titleTop = if (badgesHeight > 0f) badgesHeight + 1f * u else 0f
        val descriptionTop = titleTop + title.height + 1f * u
        val height = descriptionTop + (description?.height ?: -1f * u)

        return AlertLayout(height) { canvas, x, top ->
            badges.forEach { b ->
                val (bg, fg) = routeColors(b.route)
                fill.color = bg
                val r = RectF(x + b.x, top + b.y, x + b.x + b.w, top + b.y + badgeHeight)
                canvas.drawRoundRect(r, 1.5f * u, 1.5f * u, fill)
                setText(badgeSize, fg, BOLD)
                val tw = text.measureText(b.route.name)
                canvas.drawText(b.route.name, r.centerX() - tw / 2, r.centerY() - (text.descent() + text.ascent()) / 2, text)
            }
            title.drawAt(canvas, x, top + titleTop)
            description?.drawAt(canvas, x, top + descriptionTop)
        }
    }

    private fun qrBand(qr: InfoConfig.Qr, code: Bitmap, w: Float, u: Float): Block {
        val p = 5f * u
        val size = 24f * u
        val textX = p + size + 4f * u
        val textWidth = w - textX - p
        setText(3f * u, INK_60, SEMIBOLD, 0.25f)
        val labelHeight = lineHeight()
        val label = wrapped(qr.label, 5.5f * u, INK, SEMIBOLD, textWidth, spacing = 1.15f)
        val textHeight = labelHeight + label.height
        val height = max(size, textHeight) + 2 * p

        return Block(height) { canvas, _, top ->
            fill.color = WHITE
            canvas.drawRect(0f, top, w, top + height, fill)
            stroke.color = WHITE_30
            stroke.strokeWidth = 0.5f * u
            stroke.pathEffect = DashPathEffect(floatArrayOf(2f * u, 1.5f * u), 0f)
            canvas.drawLine(0f, top - 0.25f * u, w, top - 0.25f * u, stroke)
            stroke.pathEffect = null
            canvas.drawBitmap(code, null, RectF(p, top + p, p + size, top + p + size), bitmapPaint)
            val textTop = top + (height - textHeight) / 2
            line(canvas, "HIRDETÉS", textX, textTop, 3f * u, INK_60, SEMIBOLD, 0.25f)
            label.drawAt(canvas, textX, textTop + labelHeight)
        }
    }

    private fun nameDays(canvas: Canvas, names: List<String>, x: Float, top: Float, size: Float): Float {
        val prefix = "Névnap: "
        setText(size, WHITE_70, REGULAR)
        val baseline = top - text.fontMetrics.ascent
        canvas.drawText(prefix, x, baseline, text)
        val prefixWidth = text.measureText(prefix)
        setText(size, WHITE, REGULAR)
        canvas.drawText(names.joinToString(", "), x + prefixWidth, baseline, text)
        return top + lineHeight()
    }

    private fun footerText(feed: InfoFeed?): String {
        val credits = feed?.attributions.orEmpty().filter { it.isNotBlank() }
        return if (credits.isEmpty()) "Közérdekű információ"
        else "Közérdekű információ · " + credits.joinToString(" · ")
    }

    // ---- primitives -------------------------------------------------------------------

    private class Block(val height: Float, val draw: (Canvas, Float, Float) -> Unit)

    private inner class Wrapped(private val layout: StaticLayout?) {
        val height: Float get() = layout?.height?.toFloat() ?: 0f
        val width: Float get() = layout?.let { l -> (0 until l.lineCount).maxOfOrNull { l.getLineWidth(it) } } ?: 0f
        val layoutWidth: Float get() = layout?.width?.toFloat() ?: 0f
        fun drawAt(canvas: Canvas, x: Float, y: Float) {
            val l = layout ?: return
            canvas.save()
            canvas.translate(x, y)
            l.draw(canvas)
            canvas.restore()
        }
    }

    private fun wrapped(
        value: String,
        size: Float,
        color: Int,
        face: Typeface,
        width: Float,
        alignment: Layout.Alignment = Layout.Alignment.ALIGN_NORMAL,
        spacing: Float = 1f,
        letterSpacing: Float = 0f,
    ): Wrapped {
        if (value.isEmpty() || width <= 0f) return Wrapped(null)
        val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            textSize = size
            this.color = color
            typeface = face
            this.letterSpacing = letterSpacing
        }
        val layout = StaticLayout.Builder.obtain(value, 0, value.length, paint, width.toInt())
            .setAlignment(alignment)
            .setLineSpacing(0f, spacing)
            .setIncludePad(false)
            .build()
        return Wrapped(layout)
    }

    private fun setText(size: Float, color: Int, face: Typeface, letterSpacing: Float = 0f) {
        text.textSize = size
        text.color = color
        text.typeface = face
        text.letterSpacing = letterSpacing
    }

    private fun lineHeight(): Float = text.fontMetrics.let { it.descent - it.ascent }

    /** One line, top-aligned at [top]; returns the y below it. */
    private fun line(
        canvas: Canvas, value: String, x: Float, top: Float, size: Float, color: Int, face: Typeface,
        letterSpacing: Float = 0f,
    ): Float {
        setText(size, color, face, letterSpacing)
        canvas.drawText(value, x, top - text.fontMetrics.ascent, text)
        return top + lineHeight()
    }

    /** A display line set solid, line height equal to the type size, like the reference. */
    private fun tightLine(canvas: Canvas, value: String, x: Float, top: Float, size: Float, color: Int, face: Typeface): Float {
        setText(size, color, face)
        canvas.drawText(value, x, top + size * 0.84f, text)
        return top + size
    }

    private fun card(canvas: Canvas, x: Float, top: Float, width: Float, height: Float, u: Float, color: Int) {
        fill.color = color
        canvas.drawRoundRect(RectF(x, top, x + width, top + height), 3f * u, 3f * u, fill)
    }

    private fun routeColors(route: InfoFeed.Route): Pair<Int, Int> {
        val type = route.type.uppercase(Locale.ROOT)
        val bg = parseColor(route.color) ?: TRANSIT_COLORS[type] ?: TRANSIT_COLORS.getValue("BUS")
        // Yellow tram badges need black type; every other default reads in white.
        val fg = parseColor(route.textColor) ?: if (type == "TRAM") BLACK else WHITE
        return bg to fg
    }

    private fun parseColor(raw: String?): Int? = raw?.takeIf { it.isNotBlank() }?.let {
        runCatching { android.graphics.Color.parseColor(if (it.startsWith("#")) it else "#$it") }.getOrNull()
    }

    private fun timeOf(iso: String?): String? =
        iso?.let { runCatching { HH_MM.format(Instant.parse(it)) }.getOrNull() }

    private companion object {
        val HU: Locale = Locale("hu", "HU")
        val HH_MM: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm").withZone(InfoLayout.BUDAPEST)
        const val MAX_NAME_DAYS = 3

        val REGULAR: Typeface = Typeface.create("sans-serif", Typeface.NORMAL)
        val MEDIUM: Typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        val SEMIBOLD: Typeface = Typeface.create("sans-serif", Typeface.BOLD)
        val BOLD: Typeface = Typeface.create("sans-serif-black", Typeface.NORMAL)

        const val BG = 0xFF0B1220.toInt()
        const val WHITE = 0xFFFFFFFF.toInt()
        const val BLACK = 0xFF000000.toInt()
        const val WHITE_80 = 0xCCFFFFFF.toInt()
        const val WHITE_70 = 0xB3FFFFFF.toInt()
        const val WHITE_40 = 0x66FFFFFF
        const val WHITE_30 = 0x4DFFFFFF
        const val WHITE_05 = 0x0DFFFFFF
        const val SKY_300 = 0xFF7DD3FC.toInt()
        const val AMBER_300 = 0xFFFCD34D.toInt()
        const val AMBER_200_80 = 0xCCFDE68A.toInt()
        const val AMBER_60 = 0x99FBBF24.toInt()
        const val AMBER_10 = 0x1AFBBF24
        const val INK = 0xFF0B1220.toInt()
        const val INK_60 = 0x990B1220.toInt()

        val AQI_COLORS = listOf(0xFF64748B, 0xFF16A34A, 0xFF65A30D, 0xFFCA8A04, 0xFFEA580C, 0xFFDC2626).map { it.toInt() }

        val TRANSIT_COLORS = mapOf(
            "BUS" to 0xFF009FE3.toInt(),
            "TRAM" to 0xFFFFD800.toInt(),
            "TROLLEYBUS" to 0xFFE41F18.toInt(),
            "SUBWAY" to 0xFF333333.toInt(),
            "RAIL" to 0xFF4AA02C.toInt(),
            "FERRY" to 0xFF0B5FA5.toInt(),
        )
    }
}
