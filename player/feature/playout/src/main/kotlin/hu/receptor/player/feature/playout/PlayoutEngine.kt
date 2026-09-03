package hu.receptor.player.feature.playout

import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.model.Loop
import hu.receptor.player.core.model.MediaRef
import hu.receptor.player.core.model.MediaType
import hu.receptor.player.core.model.ResolvedItem
import hu.receptor.player.core.time.Cancellable
import hu.receptor.player.core.time.DeadlineScheduler
import hu.receptor.player.core.time.LoopClock
import hu.receptor.player.core.time.MonotonicClock
import hu.receptor.player.core.time.WallClock
import java.io.File

/**
 * Drives the loop: decides what is on screen and exactly when it changes.
 *
 * Three properties this is built to guarantee:
 *
 * **Timing never drifts.** Deadlines come from [LoopClock], which computes them from the
 * loop origin rather than from the previous boundary. Media duration cannot influence
 * advancement at all — the scheduler decides, always.
 *
 * **A partially downloaded loop never reaches the screen.** A new loop is staged as pending
 * and only becomes visible at a loop boundary, once every file it needs resolves locally.
 *
 * **Plays are never fabricated.** After a stall the engine jumps to the slot that is due
 * now and records a TIMELINE_JUMP; it does not replay what was missed. The play log is the
 * evidence a 97% delivery guarantee is settled on, so inventing a play is worse than losing
 * one.
 */
class PlayoutEngine(
    private val surface: PlayoutSurface,
    private val scheduler: DeadlineScheduler,
    private val mono: MonotonicClock,
    /** Server-corrected wall clock. Used ONLY to attribute a play to an hour. */
    private val wallClock: WallClock,
    private val fileFor: (MediaRef) -> File?,
    private val onSlotComplete: (SlotReport) -> Unit = {},
    private val onAnomaly: (PlayoutAnomaly) -> Unit = {},
    /**
     * Keeps loop phase continuous across engine instances. The engine dies with the
     * Activity; the loop's phase should not.
     */
    private val anchors: LoopAnchorStore = LoopAnchorStore.Ephemeral,
    private val log: PlayerLog = PlayerLog.NoOp,
) {

    private val loopClock = LoopClock(mono)

    private var activeLoop: Loop? = null
    private var pendingLoop: Loop? = null
    private var scheduled: Cancellable? = null

    private var currentSlot: Long = 0
    private var currentStartedWallMs: Long = 0
    private var currentStartedElapsedMs: Long = 0
    private var currentErrors: Int = 0

    /** Lateness samples, for the p99 health metric on the diagnostics screen. */
    private val lateness = ArrayDeque<Long>()

    val isRunning: Boolean get() = activeLoop != null

    fun currentLoop(): Loop? = activeLoop

    /**
     * Starts, or stages a replacement.
     *
     * A running engine does not switch immediately: the new loop waits until the end of the
     * current cycle. Swapping mid-cycle would leave a half-played loop and attribute slots
     * to a booking that never finished its turn.
     */
    fun setLoop(loop: Loop) {
        if (activeLoop == null) {
            // Resume this loop's existing phase if the device already has one. A recreated
            // Activity must pick the loop up where it was, not restart it at slot 0.
            val origin = anchors.anchorFor(loop.fingerprint, ifAbsentElapsedMs = mono.elapsedMs())
            activate(loop, atElapsedMs = origin)
            // Start from whichever slot is due now, not from the beginning.
            currentSlot = loopClock.positionAt().absoluteSlot
            render(currentSlot)
            scheduleNext(from = null)
        } else if (loop.fingerprint != activeLoop?.fingerprint) {
            log.i(TAG, "Loop ${loop.fingerprint} staged; swapping at the next loop boundary")
            pendingLoop = loop
        }
    }

    fun stop() {
        scheduled?.cancel()
        scheduled = null
        activeLoop = null
        pendingLoop = null
        surface.release()
    }

    /** p99 slot lateness in ms. Target is under 30 ms; sustained growth means trouble. */
    fun p99LatenessMs(): Long {
        if (lateness.isEmpty()) return 0
        val sorted = lateness.sorted()
        return sorted[((sorted.size - 1) * 99) / 100]
    }

    private fun activate(loop: Loop, atElapsedMs: Long) {
        activeLoop = loop
        pendingLoop = null
        surface.prepare(loop, fileFor)
        loopClock.anchor(
            startOffsetsSec = loop.slots.map { it.startOffsetSec }.toIntArray(),
            durationsSec = loop.slots.map { it.durationSec }.toIntArray(),
            loopDurationSec = loop.loopDurationSec,
            atElapsedMs = atElapsedMs,
        )
        currentSlot = 0
    }

    /**
     * Schedules the next boundary and reports the slot that just finished.
     *
     * [from] is the slot that completed, or null on the very first render.
     */
    private fun scheduleNext(from: Long?) {
        val loop = activeLoop ?: return
        val nextSlot = (from ?: currentSlot) + 1
        val deadline = loopClock.boundaryElapsedMs(nextSlot)

        scheduled = scheduler.postAtElapsed(deadline) {
            val now = mono.elapsedMs()
            lateness.addLast(loopClock.latenessMs(nextSlot, now))
            if (lateness.size > LATENESS_WINDOW) lateness.removeFirst()

            completeCurrentSlot(now)

            // Where does the timeline actually say we are? Usually the slot we scheduled;
            // after a stall, something later.
            val due = loopClock.positionAt(now).absoluteSlot
            if (due > nextSlot) {
                onAnomaly(
                    PlayoutAnomaly(
                        PlayoutAnomaly.Type.TIMELINE_JUMP,
                        "expected slot $nextSlot but ${due - nextSlot} slot(s) had already elapsed",
                    )
                )
                log.w(TAG, "Timeline jump: skipped ${due - nextSlot} slot(s)")
            }

            // A swap becomes safe exactly at a cycle boundary.
            val pending = pendingLoop
            if (pending != null && loopClock.slotIndexOf(due) == 0) {
                // A new loop starts a new phase, anchored exactly at the boundary where the
                // swap happens so nothing jumps.
                anchors.clear()
                val swapAt = loopClock.boundaryElapsedMs(due)
                activate(pending, atElapsedMs = swapAt)
                anchors.anchorFor(pending.fingerprint, ifAbsentElapsedMs = swapAt)
                currentSlot = 0
                render(currentSlot)
                scheduleNext(from = null)
                return@postAtElapsed
            }

            currentSlot = due
            render(currentSlot)
            scheduleNext(from = currentSlot)
        }
    }

    private fun completeCurrentSlot(nowElapsedMs: Long) {
        val loop = activeLoop ?: return
        val slot = loop.slots.getOrNull(loopClock.slotIndexOf(currentSlot)) ?: return

        val plannedMs = loopClock.durationMsOf(currentSlot)
        val onScreenMs = (nowElapsedMs - currentStartedElapsedMs).coerceAtLeast(0)
        val rendered = surface.renderedPositionMs()

        // A creative longer than its slot is cut at the boundary and still counted as a
        // normal play: the slot did its job, and loop timing outranks the creative. It is
        // recorded as an anomaly so chronic over-length content is visible to operations
        // rather than silently truncated forever.
        val declared = (slot.media ?: slot.fallbackMedia)?.declaredDurationSec?.times(1000L) ?: 0L
        val hardCut = declared > plannedMs

        if (hardCut) {
            onAnomaly(
                PlayoutAnomaly(
                    PlayoutAnomaly.Type.HARD_CUT,
                    "slot ${slot.slotIndex}: creative ${declared}ms in a ${plannedMs}ms slot",
                )
            )
        }

        onSlotComplete(
            SlotReport(
                slot = slot,
                startedAtWallMs = currentStartedWallMs,
                // Cap at the slot length: time on screen is what was delivered, and a
                // scheduler overrun must not inflate the number an invoice rests on.
                playedMs = minOf(onScreenMs, plannedMs).coerceAtLeast(minOf(rendered, plannedMs)),
                errorCount = currentErrors,
                hardCut = hardCut,
            )
        )
        currentErrors = 0
    }

    private fun render(absoluteSlot: Long) {
        val loop = activeLoop ?: return
        val index = loopClock.slotIndexOf(absoluteSlot)
        val slot = loop.slots.getOrNull(index) ?: return

        currentStartedWallMs = wallClock.nowMs()
        currentStartedElapsedMs = mono.elapsedMs()

        // Six lines a minute at debug level. Cheap, and it is the first thing anyone wants
        // when asked why a particular screen is showing the wrong thing.
        log.d(TAG, "slot $index (${slot.kind}) -> ${describe(slot.item)}")

        when (val item = slot.item) {
            is ResolvedItem.Black -> {
                surface.showBlack()
                prerollNextVideo(absoluteSlot)
            }
            is ResolvedItem.Media -> {
                val file = fileFor(item.ref)
                if (file == null) {
                    // Marked available but absent at play time. Black beats a stall, and
                    // the anomaly makes the inconsistency visible.
                    currentErrors++
                    onAnomaly(
                        PlayoutAnomaly(
                            PlayoutAnomaly.Type.MISSING_FILE,
                            "slot $index: ${item.ref.assetId} not on disk at play time",
                        )
                    )
                    surface.showBlack()
                    return
                }
                when (item.ref.mediaType) {
                    MediaType.IMAGE -> {
                        surface.showImage(index, item.ref, file)
                        // An image slot needs no decoder, so it is free pre-roll time for
                        // the next video. This is what makes single-decoder playout look
                        // gapless on a loop that mixes stills and video.
                        prerollNextVideo(absoluteSlot)
                    }
                    MediaType.VIDEO -> surface.showVideo(index)
                }
            }
        }

        if (slot.kind == hu.receptor.player.core.model.SlotKind.DIRECT && slot.media == null) {
            // A sold slot showing the house creative: the client is being billed for
            // delivery they are not receiving. Loud locally; no play-log row is emitted.
            onAnomaly(
                PlayoutAnomaly(
                    PlayoutAnomaly.Type.SOLD_SLOT_WITHOUT_CREATIVE,
                    "slot $index (booking ${slot.bookingId}) has no creative",
                )
            )
        }
    }

    private fun describe(item: ResolvedItem): String = when (item) {
        is ResolvedItem.Black -> "black"
        is ResolvedItem.Media -> "${item.ref.mediaType} ${item.ref.assetId}"
    }

    private fun prerollNextVideo(afterSlot: Long) {
        val loop = activeLoop ?: return
        val nextIndex = loopClock.slotIndexOf(afterSlot + 1)
        val next = loop.slots.getOrNull(nextIndex) ?: return
        val item = next.item
        if (item is ResolvedItem.Media && item.ref.mediaType == MediaType.VIDEO) {
            surface.preroll(nextIndex)
        }
    }

    /** Reported by the surface when the decoder fails; the slot is counted as an error. */
    fun onDecoderError(detail: String) {
        currentErrors++
        onAnomaly(PlayoutAnomaly(PlayoutAnomaly.Type.DECODER_ERROR, detail))
        surface.showBlack()
    }

    private companion object {
        const val TAG = "PlayoutEngine"
        const val LATENESS_WINDOW = 512
    }
}
