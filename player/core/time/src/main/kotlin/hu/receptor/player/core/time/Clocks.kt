package hu.receptor.player.core.time

/**
 * Wall-clock time: what "now" is on a calendar. Steps when NTP corrects the device.
 *
 * Used **only** for play-log hour attribution. Never for slot timing — a mid-loop NTP step
 * would otherwise shift or duplicate a slot boundary.
 */
fun interface WallClock {
    fun nowMs(): Long
}

/**
 * Monotonic time since boot, including deep sleep. Never steps, never goes backwards.
 *
 * This is the base clock for every playout deadline. On Android it is
 * `SystemClock.elapsedRealtime()` — not `uptimeMillis()`, which pauses in deep sleep, and
 * not the wall clock, which NTP can move under us.
 */
fun interface MonotonicClock {
    fun elapsedMs(): Long
}

/** A scheduled deadline that can be cancelled. */
interface Cancellable {
    fun cancel()
}

/**
 * Schedules work at a point on the [MonotonicClock] timeline.
 *
 * The production implementation posts to the main looper, which is also ExoPlayer's
 * application thread, so a slot swap costs no cross-thread hop. The price of that is
 * absolute discipline in the callbacks: no disk, no network, no hashing, no database.
 */
interface DeadlineScheduler {
    fun postAtElapsed(elapsedMs: Long, action: () -> Unit): Cancellable
}
