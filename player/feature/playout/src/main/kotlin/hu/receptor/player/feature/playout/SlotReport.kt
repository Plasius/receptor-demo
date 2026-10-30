package hu.receptor.player.feature.playout

import hu.receptor.player.core.model.LoopSlot

/** One completed slot, as the play-log recorder will consume it in Phase 4. */
data class SlotReport(
    val slot: LoopSlot,
    /**
     * The creative actually shown, which is not always `slot.media`: a rotating booking
     * shows a different one each cycle, and the play log must name what was on screen
     * rather than what the slot nominally holds.
     */
    val playedMedia: hu.receptor.player.core.model.MediaRef?,
    /** Wall-clock time the slot STARTED — the hour it is attributed to. */
    val startedAtWallMs: Long,
    val playedMs: Long,
    val errorCount: Int,
    /** True when the creative outran its slot and was cut at the boundary. */
    val hardCut: Boolean,
)

/** Something worth an operator's attention. Surfaced locally and via the heartbeat. */
data class PlayoutAnomaly(val type: Type, val detail: String) {
    enum class Type {
        /** A creative longer than its slot; cut at the boundary, counted as a normal play. */
        HARD_CUT,
        /** The timeline jumped: a stall, a freeze, or a display glitch. */
        TIMELINE_JUMP,
        /** The decoder failed or the file was unusable; the slot showed black. */
        DECODER_ERROR,
        /** A video slot ran its time but the player never advanced: the screen was black. */
        NOTHING_RENDERED,
        /** A required file was missing at play time despite being marked available. */
        MISSING_FILE,
        /** A sold slot whose booking has no creative — the client is getting nothing. */
        SOLD_SLOT_WITHOUT_CREATIVE,
        /** An info screen this build cannot draw — unknown template or version. Shown black. */
        INFO_UNSUPPORTED,
    }
}
