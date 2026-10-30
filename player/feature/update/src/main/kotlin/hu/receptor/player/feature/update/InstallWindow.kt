package hu.receptor.player.feature.update

import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.temporal.ChronoUnit

/**
 * Local hours in which an install may happen.
 *
 * An install kills the process: a few seconds of black and a restarted loop. At 03:00 that
 * is invisible; mid-afternoon it is a gap in paid airtime. Installs are staggered over
 * 03:00–04:00, before the daily 04:30 reboot, so one never cuts the other short. Downloading is not
 * restricted — the APK is fetched and verified during the day, and only the install waits.
 */
data class InstallWindow(val startHour: Int = 3, val endHour: Int = 5) {

    init {
        require(startHour in 0..23 && endHour in 0..24 && startHour != endHour) {
            "invalid install window $startHour-$endHour"
        }
    }

    fun isOpen(epochMs: Long, zone: ZoneId): Boolean {
        val hour = local(epochMs, zone).hour
        return if (startHour < endHour) hour in startHour until endHour
        else hour >= startHour || hour < endHour
    }

    fun msUntilOpen(epochMs: Long, zone: ZoneId): Long {
        if (isOpen(epochMs, zone)) return 0
        val now = local(epochMs, zone)
        var open = now.withHour(startHour).truncatedTo(ChronoUnit.HOURS)
        if (!open.isAfter(now)) open = open.plusDays(1)
        return Duration.between(now, open).toMillis()
    }

    private fun local(epochMs: Long, zone: ZoneId): ZonedDateTime =
        ZonedDateTime.ofInstant(Instant.ofEpochMilli(epochMs), zone)
}
