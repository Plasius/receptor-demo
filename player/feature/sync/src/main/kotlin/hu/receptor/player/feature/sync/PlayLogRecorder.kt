package hu.receptor.player.feature.sync

import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.model.LoopSlot
import hu.receptor.player.core.model.PlayLogKind
import hu.receptor.player.core.model.PlayLogStore
import hu.receptor.player.core.model.SlotKind
import hu.receptor.player.core.time.HourBoundaries

/**
 * Turns completed slots into proof-of-play rows.
 *
 * **Which slots become evidence** is the consequential decision here, and it is narrow on
 * purpose. Only a `direct` slot playing its own booked creative produces a row:
 *
 *  - an `empty` slot is unsold — nobody is owed anything;
 *  - an unfilled `programmatic` slot belongs to Broadsign's proof-of-play, not Receptor's;
 *  - a `direct` slot **whose booking has no creative** produces nothing either, and that is
 *    the subtle one. The house creative played, but the booking delivered nothing. Recording
 *    it as delivered would let a client be billed, and a 97% guarantee be met, on advertising
 *    that never aired. The absence is the honest record, and the anomaly raised at playout
 *    time is what makes it visible.
 *
 * **Hour attribution** uses the hour the slot *started*, on the server-corrected clock. A
 * slot straddling the boundary belongs to the hour it began in — simple, deterministic, and
 * agreed with the backend owner.
 */
class PlayLogRecorder(
    private val store: PlayLogStore,
    private val log: PlayerLog = PlayerLog.NoOp,
) {

    /**
     * @param startedAtWallMs server-corrected wall clock at the moment the slot started.
     * @param playedMs time the slot was actually on screen, capped at its planned length.
     */
    suspend fun record(
        slot: LoopSlot,
        startedAtWallMs: Long,
        playedMs: Long,
        errorCount: Int,
        atMs: Long,
        /**
         * The creative actually on screen. For a rotating booking this differs from
         * `slot.media`, and the evidence has to name what played rather than what the slot
         * nominally holds. Defaults to the slot's own creative, which is correct for every
         * non-rotating slot.
         */
        playedMedia: hu.receptor.player.core.model.MediaRef? = null,
    ) {
        if (!slot.isReportable) {
            if (slot.kind == SlotKind.DIRECT && slot.media == null) {
                // Worth a log line even though no row is written: a booked slot delivering
                // nothing is a commercial problem, not a quiet one.
                log.w(
                    TAG,
                    "Slot ${slot.slotIndex} (campaign ${slot.campaignId ?: slot.bookingId}) has no creative; " +
                        "no play-log row written",
                )
            }
            return
        }

        store.recordSlot(
            hourStartMs = HourBoundaries.hourStartMs(startedAtWallMs),
            slotIndex = slot.slotIndex,
            // Only DIRECT is ever emitted in v1. PlayLogKind has no EMPTY member at all,
            // because that value 422s an entire batch.
            kind = PlayLogKind.DIRECT,
            // Playlists since 2026-10-16 send only campaignId; bookingId covers older servers.
            campaignId = slot.campaignId ?: slot.bookingId,
            mediaAssetId = (playedMedia ?: slot.media)?.assetId,
            playedMs = playedMs,
            errorCount = errorCount,
            atMs = atMs,
        )
    }

    private companion object { const val TAG = "PlayLogRecorder" }
}
