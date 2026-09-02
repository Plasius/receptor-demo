package hu.receptor.player.core.time

import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

/** UTC hour bucketing and the exact wire format the play-log endpoint demands. */
object HourBoundaries {

    const val HOUR_MS: Long = 3_600_000L

    /**
     * Floors to the containing UTC hour. Epoch milliseconds align to UTC hours, so this is
     * exact arithmetic rather than calendar maths — and it stays correct across DST,
     * because the buckets are UTC and Budapest's offset never enters into it.
     */
    fun hourStartMs(atMs: Long): Long = Math.floorDiv(atMs, HOUR_MS) * HOUR_MS

    fun isHourAligned(ms: Long): Boolean = ms % HOUR_MS == 0L

    /**
     * `yyyy-MM-dd'T'HH:mm:ss.SSS'Z'`, always UTC, always with a literal `Z`.
     *
     * Not `Instant.toString()`: that omits the fractional part when it is zero. zod's
     * `.datetime()` would accept either, but the server rejects any offset form — an
     * `OffsetDateTime` carrying `+02:00` 422s the *entire batch*, not just one entry. So
     * the format is pinned here, once, and asserted by golden tests.
     *
     * See docs/spec-notes.md §9.
     */
    private val ISO_UTC_MILLIS: DateTimeFormatter =
        DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC)

    fun formatUtc(ms: Long): String = ISO_UTC_MILLIS.format(Instant.ofEpochMilli(ms))

    fun parseUtc(iso: String): Long = Instant.parse(iso).toEpochMilli()
}
