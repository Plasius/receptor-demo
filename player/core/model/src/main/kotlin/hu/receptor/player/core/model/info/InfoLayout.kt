package hu.receptor.player.core.model.info

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/**
 * What an info screen shows, decided without drawing anything — so the rules that matter
 * (order, null panels, offline fallback) are testable on the JVM.
 */
object InfoLayout {

    val BUDAPEST: ZoneId = ZoneId.of("Europe/Budapest")

    /**
     * The panels to draw, in the configured order.
     *
     * A panel whose data is null is left out entirely — no empty boxes, which on a public
     * screen read as "broken". Transit alerts appear only during a disruption.
     *
     * With no feed at all (first boot, never online), only the date can be drawn: it comes
     * from the local clock. Everything else waits for data rather than inventing it.
     */
    fun visiblePanels(config: InfoConfig, feed: InfoFeed?): List<InfoPanel> {
        val configured = config.knownPanels
        if (feed == null) return configured.filter { it == InfoPanel.DAY }
        return configured.filter { panel ->
            when (panel) {
                InfoPanel.DAY -> true
                InfoPanel.WEATHER -> feed.weather != null
                InfoPanel.AIR_QUALITY -> feed.airQuality != null
                InfoPanel.TRANSIT_ALERTS -> feed.transitAlerts?.alerts?.isNotEmpty() == true
                InfoPanel.QR -> config.qr != null
            }
        }
    }

    /**
     * Today's date line. The feed's, when it is for today; otherwise computed locally.
     *
     * A unit offline since yesterday still holds yesterday's feed, and showing yesterday's
     * date — with yesterday's name days — on a public screen is worse than showing the date
     * alone. So a stale day is replaced, and its name days dropped with it.
     */
    fun dayFor(feed: InfoFeed?, nowMs: Long): InfoFeed.Day {
        val today = Instant.ofEpochMilli(nowMs).atZone(BUDAPEST).toLocalDate()
        val fromFeed = feed?.day
        if (fromFeed != null && fromFeed.date == today.toString()) return fromFeed
        return localDay(today)
    }

    fun localDay(date: LocalDate): InfoFeed.Day = InfoFeed.Day(
        date = date.toString(),
        label = "${date.year}. ${MONTHS[date.monthValue - 1]} ${date.dayOfMonth}.",
        weekday = WEEKDAYS[date.dayOfWeek.value - 1],
        nameDays = emptyList(),
    )

    private val MONTHS = listOf(
        "január", "február", "március", "április", "május", "június",
        "július", "augusztus", "szeptember", "október", "november", "december",
    )
    private val WEEKDAYS = listOf("hétfő", "kedd", "szerda", "csütörtök", "péntek", "szombat", "vasárnap")
}
