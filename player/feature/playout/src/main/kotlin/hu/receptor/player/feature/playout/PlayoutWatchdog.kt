package hu.receptor.player.feature.playout

import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.time.MonotonicClock

/**
 * Notices when playout has silently stopped.
 *
 * The failure this exists for is not a crash — a crash is loud, and the HOME registration
 * relaunches the process. It is the quiet one: the scheduler stops ticking, or the decoder
 * wedges and stops producing frames, and the screen holds a single frame indefinitely while
 * the app reports itself perfectly healthy. From the operator's side that is invisible: the
 * device is online, heartbeating, and on the right playlist version.
 *
 * Two independent signals, because either can fail alone:
 *
 *  - **the scheduler ticked** — proves the timeline is advancing;
 *  - **frames rendered** — proves the decoder is actually producing output. A ticking
 *    scheduler in front of a wedged decoder still shows a frozen screen.
 *
 * Escalation is deliberately graded, cheapest first, because each step costs more visible
 * black: re-render the current slot, then rebuild the player, then let the process die so
 * the HOME registration brings back a clean one.
 */
class PlayoutWatchdog(
    private val mono: MonotonicClock,
    private val log: PlayerLog,
    private val onRerender: () -> Unit,
    private val onRebuildPlayer: () -> Unit,
    private val onGiveUp: () -> Unit,
    private val slotToleranceMs: Long = DEFAULT_SLOT_TOLERANCE_MS,
) {

    @Volatile private var lastTickElapsedMs: Long = 0
    @Volatile private var lastFrameElapsedMs: Long = 0
    @Volatile private var expectedSlotDurationMs: Long = 10_000
    @Volatile private var escalations: Int = 0
    @Volatile private var armed: Boolean = false

    /** Called on every slot boundary. */
    fun onTick(slotDurationMs: Long) {
        expectedSlotDurationMs = slotDurationMs
        lastTickElapsedMs = mono.elapsedMs()
        armed = true
        escalations = 0
    }

    /** Called when the renderer confirms a frame reached the screen. */
    fun onFrameRendered() {
        lastFrameElapsedMs = mono.elapsedMs()
    }

    /** A still image needs no further frames, so frame staleness must not count against it. */
    fun onStaticContent() {
        lastFrameElapsedMs = mono.elapsedMs()
    }

    fun standDown() {
        armed = false
    }

    /**
     * Runs periodically off the playout thread. Returns true if it intervened.
     */
    fun check(): Boolean {
        if (!armed) return false
        val now = mono.elapsedMs()
        val deadline = expectedSlotDurationMs + slotToleranceMs

        val tickStale = now - lastTickElapsedMs > deadline
        val frameStale = now - lastFrameElapsedMs > deadline

        if (!tickStale && !frameStale) return false

        val reason = when {
            tickStale && frameStale -> "scheduler and renderer both stalled"
            tickStale -> "scheduler stopped ticking"
            else -> "renderer stopped producing frames"
        }

        escalations++
        log.e(TAG, "Playout watchdog: $reason (escalation $escalations)")

        when (escalations) {
            1 -> onRerender()
            2 -> onRebuildPlayer()
            else -> {
                // Nothing cheaper worked. A clean process is worth a few seconds of black;
                // a frozen screen for a week is not.
                log.e(TAG, "Playout unrecoverable; exiting so the launcher restarts us")
                onGiveUp()
            }
        }
        // Reset the clocks so the next check measures the recovery attempt, not the
        // original stall.
        lastTickElapsedMs = now
        lastFrameElapsedMs = now
        return true
    }

    private companion object {
        const val TAG = "PlayoutWatchdog"
        /** Generous: a slow decode is not a stall, and a false positive costs visible black. */
        const val DEFAULT_SLOT_TOLERANCE_MS = 5_000L
    }
}
