package hu.receptor.player.feature.playout

import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.model.Loop
import hu.receptor.player.core.model.MediaRef
import hu.receptor.player.core.model.MediaType
import hu.receptor.player.core.model.info.InfoConfig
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
    /**
     * The parsed config of an info creative. Parsed once, off this thread, after download
     * (see [InfoConfigs]); here it is a memory lookup, because nothing on the deadline path
     * may touch the disk.
     */
    private val infoConfigFor: (MediaRef) -> InfoConfig.Result =
        { InfoConfig.Result.Invalid("this player has no info renderer") },
    private val onSlotComplete: (SlotReport) -> Unit = {},
    private val onAnomaly: (PlayoutAnomaly) -> Unit = {},
    /**
     * Video has rendered nothing for [STALL_SLOTS_BEFORE_ESCALATION] video slots in a row,
     * despite a decoder reset after each: the codec service itself is wedged, and only a
     * device reboot clears it (DEMO-02-1, 2026-10-30). The app decides whether to reboot.
     */
    private val onPersistentStall: () -> Unit = {},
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
    private var stalledVideoSlots: Int = 0
    private var currentItem: ResolvedItem = ResolvedItem.Black
    private var currentMedia: MediaRef? = null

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
        // A dark screen (nothing booked) has no cycle to finish, so a loop with bookings
        // starts at once rather than waiting for a boundary that will never come.
        if (activeLoop == null || activeLoop?.slots?.isEmpty() == true) {
            start(loop)
        } else if (activeLoop?.sameContentAs(loop) == true) {
            // Only the version changed, as after a switch to a pre-loaded loop followed by the
            // early poll (D51). A swap would re-prepare the decoder for nothing, and loop swaps
            // are where units have frozen.
            activeLoop = loop
            pendingLoop = null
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

    /**
     * Starts [loop] from whichever slot is due now, not from the beginning. No stored anchor
     * is needed: phase comes from the wall clock, so a recreated engine lands on exactly the
     * slot the loop is due to be showing.
     */
    private fun start(loop: Loop) {
        activate(loop, atElapsedMs = mono.elapsedMs())
        if (loop.slots.isEmpty()) return
        currentSlot = loopClock.positionAt().absoluteSlot
        render(currentSlot)
        scheduleNext(from = null)
    }

    private fun activate(loop: Loop, atElapsedMs: Long) {
        activeLoop = loop
        pendingLoop = null
        surface.prepare(loop, fileFor)
        if (loop.slots.isEmpty()) {
            // Nothing booked (player-api 2026-10-16: `slots: []`). The screen stays dark
            // until the next playlist brings bookings; there is no clock to anchor and no
            // slot to schedule, so nothing is played or logged.
            scheduled?.cancel()
            scheduled = null
            surface.showBlack()
            log.i(TAG, "Nothing booked: screen dark until the playlist changes")
            return
        }
        loopClock.anchor(
            startOffsetsSec = loop.slots.map { it.startOffsetSec }.toIntArray(),
            durationsSec = loop.slots.map { it.durationSec }.toIntArray(),
            loopDurationSec = loop.loopDurationSec,
            atElapsedMs = atElapsedMs,
            // Phase from the server-corrected wall clock, so every screen on the network is
            // showing the same slot at the same moment.
            wallClockMs = wallClock.nowMs(),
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
                // The new loop takes the same wall-clock phase, so the swap is seamless and
                // every device on the network swaps into step with each other.
                start(pending)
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

        // The play log must not claim a play the screen did not show. A video whose player
        // never moved off its first frame (a dead or idle decoder — DEMO-07-1, 2026-10-30)
        // is counted as an error, so the evidence carries it even when no exception fired.
        if (currentErrors == 0 && currentMedia?.mediaType == MediaType.VIDEO && onScreenMs >= NOTHING_RENDERED_AFTER_MS &&
            rendered < NOTHING_RENDERED_BELOW_MS
        ) {
            currentErrors++
            onAnomaly(
                PlayoutAnomaly(
                    PlayoutAnomaly.Type.NOTHING_RENDERED,
                    "slot ${slot.slotIndex}: ${currentMedia?.assetId} did not advance in ${onScreenMs}ms",
                )
            )
            surface.recover()
            if (++stalledVideoSlots >= STALL_SLOTS_BEFORE_ESCALATION) {
                stalledVideoSlots = 0
                onPersistentStall()
            }
        } else if (currentMedia?.mediaType == MediaType.VIDEO && currentErrors == 0) {
            stalledVideoSlots = 0
        }

        // A creative longer than its slot is cut at the boundary and still counted as a
        // normal play: the slot did its job, and loop timing outranks the creative. It is
        // recorded as an anomaly so chronic over-length content is visible to operations
        // rather than silently truncated forever.
        val declared = (currentMedia ?: slot.media ?: slot.fallbackMedia)
            ?.declaredDurationSec?.times(1000L) ?: 0L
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
                playedMedia = currentMedia,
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
        // Resolved once, here, and remembered: the play log must report the creative that
        // was actually on screen, which for a rotating booking differs from slot.media.
        currentItem = slot.itemAt(currentStartedWallMs, loop.loopDurationSec)
        currentMedia = (currentItem as? ResolvedItem.Media)?.ref

        // Six lines a minute at debug level. Cheap, and it is the first thing anyone wants
        // when asked why a particular screen is showing the wrong thing.
        log.d(TAG, "slot $index (${slot.kind}) -> ${describe(slot.item)}")

        when (val item = currentItem) {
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
                    MediaType.VIDEO -> surface.showVideo(index, item.ref)
                    MediaType.INFO -> showInfo(index, item.ref)
                }
                // Drawn, not decoded: an info slot is pre-roll time for the next video, exactly
                // like an image slot. Black after an unsupported template is too.
                if (item.ref.mediaType == MediaType.INFO) prerollNextVideo(absoluteSlot)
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

    /**
     * An info screen the template of which this build does not know is not a crash and not a
     * stall: it is black for the slot's duration and an anomaly the operator can see. The
     * server is allowed to be ahead of the fleet.
     */
    private fun showInfo(index: Int, ref: MediaRef) {
        when (val result = infoConfigFor(ref)) {
            is InfoConfig.Result.Ok -> surface.showInfo(index, ref, result.config)
            is InfoConfig.Result.Unsupported -> unsupportedInfo(index, ref, result.reason)
            is InfoConfig.Result.Invalid -> unsupportedInfo(index, ref, result.reason)
        }
    }

    private fun unsupportedInfo(index: Int, ref: MediaRef, reason: String) {
        currentErrors++
        onAnomaly(PlayoutAnomaly(PlayoutAnomaly.Type.INFO_UNSUPPORTED, "slot $index: ${ref.assetId}: $reason"))
        surface.showBlack()
    }

    private fun describe(item: ResolvedItem): String = when (item) {
        is ResolvedItem.Black -> "black"
        is ResolvedItem.Media -> "${item.ref.mediaType} ${item.ref.assetId}"
    }

    private fun prerollNextVideo(afterSlot: Long) {
        val loop = activeLoop ?: return
        val nextIndex = loopClock.slotIndexOf(afterSlot + 1)
        val next = loop.slots.getOrNull(nextIndex) ?: return
        val item = next.itemAt(wallClock.nowMs(), loop.loopDurationSec)
        if (item is ResolvedItem.Media && item.ref.mediaType == MediaType.VIDEO) {
            surface.preroll(nextIndex, item.ref)
        }
    }

    /** Reported by the surface when the decoder fails; the slot is counted as an error. */
    fun onDecoderError(detail: String) {
        currentErrors++
        onAnomaly(PlayoutAnomaly(PlayoutAnomaly.Type.DECODER_ERROR, "$detail | playing ${currentMedia?.assetId}"))
        surface.showBlack()
    }

    private companion object {
        const val TAG = "PlayoutEngine"
        const val LATENESS_WINDOW = 512
        const val NOTHING_RENDERED_AFTER_MS = 3_000L
        /** Six stalled video slots in a row is about a minute of frozen screen. */
        const val STALL_SLOTS_BEFORE_ESCALATION = 6
        const val NOTHING_RENDERED_BELOW_MS = 500L
    }
}
