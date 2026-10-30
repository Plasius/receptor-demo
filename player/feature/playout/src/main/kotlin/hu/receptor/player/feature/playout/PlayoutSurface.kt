package hu.receptor.player.feature.playout

import hu.receptor.player.core.model.Loop
import hu.receptor.player.core.model.MediaRef
import hu.receptor.player.core.model.info.InfoConfig
import java.io.File

/**
 * What the engine can ask the screen to do.
 *
 * An abstraction because everything interesting about playout — deadline arithmetic, hard
 * cuts, catch-up after a stall, when a swap is safe — is pure logic, and pinning it to
 * ExoPlayer would make it testable only on a device. The ExoPlayer implementation is a thin
 * adapter; the decisions live in [PlayoutEngine].
 *
 * Every method is called on the scheduler thread at a slot boundary and **must be O(1)**.
 * No disk, no network, no hashing, no database: a slow call here shows up as visible
 * lateness on a 55-inch screen.
 */
interface PlayoutSurface {

    /** Loads a loop's media. Called on a swap, never at a slot boundary. */
    fun prepare(loop: Loop, fileFor: (MediaRef) -> File?)

    /**
     * Shows [ref]'s video from its first frame.
     *
     * Addressed by creative rather than by slot: a rotating booking shows a different file
     * on each loop, so "the video for slot 5" is not a single thing.
     */
    fun showVideo(slotIndex: Int, ref: MediaRef)

    /** Shows a still. Rendered outside the player, so it needs no decoder. */
    fun showImage(slotIndex: Int, ref: MediaRef, file: File)

    /**
     * Shows an info screen (spec §6a), drawn by the player from [config] and the live feed.
     * Like an image, it needs no decoder — so it is pre-roll time for the next video.
     */
    fun showInfo(slotIndex: Int, ref: MediaRef, config: InfoConfig)

    /** Shows black — an unsold slot with no house creative, or a decoder failure. */
    fun showBlack()

    /**
     * Decodes the first frame of [slotIndex]'s video behind whatever is currently visible,
     * without showing it.
     *
     * This is what makes single-decoder playout look gapless. Whenever the visible slot is
     * an image or black, the next video can be brought to its first frame behind the opaque
     * plane, so the eventual transition is a pure visibility flip with no decode gap.
     */
    fun preroll(slotIndex: Int, ref: MediaRef)

    /**
     * Resets the decoder after a slot that rendered nothing, so the next slot starts from a
     * fresh codec instead of the stuck one.
     */
    fun recover() {}

    /** How much of the current item has actually rendered. Used for honest playedMs. */
    fun renderedPositionMs(): Long

    fun release()
}
