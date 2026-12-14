package hu.receptor.player.testing

import hu.receptor.player.core.time.Cancellable
import hu.receptor.player.core.time.DeadlineScheduler
import hu.receptor.player.core.time.MonotonicClock
import hu.receptor.player.core.time.WallClock
import java.util.PriorityQueue

/**
 * Wall and monotonic time driven independently.
 *
 * The independence is the point: it lets a test simulate an NTP step (wall clock jumps,
 * monotonic does not) and prove that slot timing is unaffected while hour attribution
 * moves. A single fake clock driving both could not express that, and it is exactly the
 * case that decides whether a month of billing evidence lands in the right buckets.
 */
class FakeClock(
    wallMs: Long = DEFAULT_WALL_MS,
    elapsedMs: Long = 0L,
) : WallClock, MonotonicClock {

    var wallMs: Long = wallMs
        private set
    var elapsedMs: Long = elapsedMs
        private set

    override fun nowMs(): Long = wallMs
    override fun elapsedMs(): Long = elapsedMs

    /** Advances both clocks, as ordinary time passing. */
    fun advance(ms: Long) {
        require(ms >= 0) { "Time does not run backwards" }
        wallMs += ms
        elapsedMs += ms
    }

    /** An NTP correction: wall time steps, monotonic time is untouched. */
    fun stepWallClock(deltaMs: Long) {
        wallMs += deltaMs
    }

    /** A dead-RTC boot, for exercising the clock-sanity guard. */
    fun setWallClock(ms: Long) {
        wallMs = ms
    }

    companion object {
        /** 2026-09-01T10:00:00Z — the timestamp used throughout docs/player-api.md. */
        const val DEFAULT_WALL_MS = 1_788_256_800_000L
    }
}

/**
 * Runs deadlines when a [FakeClock] passes them, so a 24-hour playout scenario executes in
 * microseconds rather than a day.
 */
class FakeScheduler(private val clock: FakeClock) : DeadlineScheduler {

    private data class Task(val atElapsedMs: Long, val seq: Long, val action: () -> Unit)

    private val queue = PriorityQueue<Task>(compareBy({ it.atElapsedMs }, { it.seq }))
    private var sequence = 0L

    /** Deadlines fired so far — a cheap assertion target for drift tests. */
    var firedCount: Int = 0
        private set

    override fun postAtElapsed(elapsedMs: Long, action: () -> Unit): Cancellable {
        val task = Task(elapsedMs, sequence++, action)
        queue.add(task)
        return object : Cancellable {
            override fun cancel() { queue.remove(task) }
        }
    }

    /**
     * Advances the clock, firing every deadline that falls due — and firing them *at their
     * own deadline*, not at the end of the jump, so a task that schedules the next one
     * sees the correct time.
     */
    fun advance(ms: Long) {
        val target = clock.elapsedMs() + ms
        while (true) {
            val next = queue.peek() ?: break
            if (next.atElapsedMs > target) break
            queue.poll()
            val step = next.atElapsedMs - clock.elapsedMs()
            if (step > 0) clock.advance(step)
            firedCount++
            next.action()
        }
        val remaining = target - clock.elapsedMs()
        if (remaining > 0) clock.advance(remaining)
    }

    /**
     * Moves time forward **without running anything** — a frozen process, a display HAL
     * stall, an app the system stopped scheduling.
     *
     * Distinct from [advance], which faithfully runs every deadline in order and therefore
     * models normal operation rather than a fault. A test that reaches for [advance] to
     * simulate a stall is really testing that the scheduler works.
     *
     * After a freeze, the next [advance] fires the overdue deadlines late, which is exactly
     * what the real handler does when the process resumes.
     */
    fun freeze(ms: Long) {
        clock.advance(ms)
    }

    fun pendingCount(): Int = queue.size
}
