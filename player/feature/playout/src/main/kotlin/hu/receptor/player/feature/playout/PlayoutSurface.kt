package hu.receptor.player.feature.playout

import hu.receptor.player.core.model.Loop
import hu.receptor.player.core.model.MediaRef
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

    /** Shows the video for [slotIndex], starting from its first frame. */
    fun showVideo(slotIndex: Int)

    /** Shows a still. Rendered outside the player, so it needs no decoder. */
    fun showImage(slotIndex: Int, ref: MediaRef, file: File)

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
    fun preroll(slotIndex: Int)

    /** How much of the current item has actually rendered. Used for honest playedMs. */
    fun renderedPositionMs(): Long

    fun release()
}
