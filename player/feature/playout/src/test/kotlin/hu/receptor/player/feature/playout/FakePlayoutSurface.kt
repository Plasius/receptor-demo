package hu.receptor.player.feature.playout

import hu.receptor.player.core.model.Loop
import hu.receptor.player.core.model.MediaRef
import hu.receptor.player.core.model.info.InfoConfig
import java.io.File

/**
 * Records what the engine asked the screen to do, in order.
 *
 * The engine's interesting behaviour — hard cuts, catch-up after a stall, when a swap is
 * safe, pre-roll placement — is all expressible as a sequence of these calls, so it can be
 * verified without a decoder or a display.
 */
class FakePlayoutSurface : PlayoutSurface {

    sealed interface Call {
        data class Prepare(val fingerprint: String) : Call
        data class Video(val slotIndex: Int, val assetId: String = "") : Call
        data class Image(val slotIndex: Int, val assetId: String) : Call
        data class Info(val slotIndex: Int, val assetId: String, val title: String) : Call
        data object Black : Call
        data class Preroll(val slotIndex: Int, val assetId: String = "") : Call
        data object Release : Call
    }

    val calls = mutableListOf<Call>()

    /** What the surface claims has rendered; tests set this to model a decoder. */
    /** A healthy player has moved through the clip by the end of the slot; 0 means it never did. */
    var renderedMs: Long = 10_000

    /** Only the visible-content calls, for assertions that ignore pre-roll bookkeeping. */
    fun visibleCalls(): List<Call> = calls.filter {
        it is Call.Video || it is Call.Image || it is Call.Info || it is Call.Black
    }

    fun shownSlotIndices(): List<Int> = calls.mapNotNull {
        when (it) {
            is Call.Video -> it.slotIndex
            is Call.Image -> it.slotIndex
            is Call.Info -> it.slotIndex
            else -> null
        }
    }

    override fun prepare(loop: Loop, fileFor: (MediaRef) -> File?) {
        calls += Call.Prepare(loop.fingerprint.value)
    }

    override fun showVideo(slotIndex: Int, ref: MediaRef) {
        calls += Call.Video(slotIndex, ref.assetId)
    }

    override fun showImage(slotIndex: Int, ref: MediaRef, file: File) {
        calls += Call.Image(slotIndex, ref.assetId)
    }

    override fun showInfo(slotIndex: Int, ref: MediaRef, config: InfoConfig) {
        calls += Call.Info(slotIndex, ref.assetId, config.title)
    }

    override fun showBlack() { calls += Call.Black }

    override fun preroll(slotIndex: Int, ref: MediaRef) {
        calls += Call.Preroll(slotIndex, ref.assetId)
    }

    var recoveries = 0
    override fun recover() { recoveries++ }

    override fun renderedPositionMs(): Long = renderedMs

    override fun release() { calls += Call.Release }
}
