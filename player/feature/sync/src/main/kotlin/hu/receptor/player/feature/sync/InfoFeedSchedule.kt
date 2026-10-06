package hu.receptor.player.feature.sync

import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import kotlin.math.max

/**
 * When the info feed may be fetched (D44).
 *
 * The spec suggests every `refreshAfterSec` (60 s). The operator's call is every 15 minutes and
 * never between 01:00 and 04:30 Budapest time: the data it carries — weather, air quality,
 * disruptions — does not move fast enough for a minute-by-minute refresh to be visible on a
 * screen, and in the small hours nobody is looking. The clock and the date are drawn locally,
 * so they stay correct through the night regardless.
 *
 * The server can still ask for *less* traffic (a longer `refreshAfterSec`), never more.
 */
data class InfoFeedSchedule(
    val intervalMs: Long = 15 * 60_000L,
    val quietFrom: LocalTime = LocalTime.of(1, 0),
    val quietUntil: LocalTime = LocalTime.of(4, 30),
    val zone: ZoneId = ZoneId.of("Europe/Budapest"),
    val retryMs: Long = 5 * 60_000L,
    val maxIntervalMs: Long = 60 * 60_000L,
) {

    fun isQuiet(nowMs: Long): Boolean {
        val t = localTime(nowMs)
        return if (quietFrom < quietUntil) t >= quietFrom && t < quietUntil
        else t >= quietFrom || t < quietUntil
    }

    /** Time until the quiet window ends; zero outside it. */
    fun msUntilQuietEnds(nowMs: Long): Long {
        if (!isQuiet(nowMs)) return 0
        val now = Instant.ofEpochMilli(nowMs).atZone(zone)
        var end = now.with(quietUntil).truncatedTo(ChronoUnit.MINUTES)
        if (!end.isAfter(now)) end = end.plusDays(1)
        return end.toInstant().toEpochMilli() - nowMs
    }

    /**
     * How long to wait after a fetch. A success waits the interval, or longer if the server
     * asks; a failure retries sooner, though never more often than the interval would allow
     * anyway when the interval is short.
     */
    fun delayAfter(fresh: Boolean, serverRefreshSec: Int?): Long =
        if (fresh) max(intervalMs, (serverRefreshSec ?: 0) * 1000L).coerceAtMost(maxIntervalMs)
        else minOf(retryMs, intervalMs)

    private fun localTime(nowMs: Long): LocalTime =
        Instant.ofEpochMilli(nowMs).atZone(zone).toLocalTime()
}
