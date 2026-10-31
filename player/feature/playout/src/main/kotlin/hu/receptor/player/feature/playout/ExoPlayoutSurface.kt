package hu.receptor.player.feature.playout

import android.content.Context
import android.graphics.ImageDecoder
import android.view.SurfaceView
import android.view.TextureView
import android.view.View
import android.widget.ImageView
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.analytics.AnalyticsListener
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.model.Loop
import hu.receptor.player.core.model.MediaRef
import hu.receptor.player.core.model.info.InfoConfig
import hu.receptor.player.feature.playout.info.InfoScreenView
import hu.receptor.player.core.model.MediaType
import hu.receptor.player.core.model.ResolvedItem
import java.io.File

/**
 * The ExoPlayer implementation of [PlayoutSurface]: single decoder, three render planes.
 *
 * Four decisions carry the visual quality of the transition, and each of them is here for a
 * measured reason rather than a stylistic one:
 *
 * **`setPauseAtEndOfMediaItems(true)`** — the keystone. The player can never advance by
 * itself, so media duration is *structurally incapable* of driving slot timing. An
 * under-length creative holds its last frame until the deadline (correct signage
 * behaviour); an over-length one is cut by the scheduler.
 *
 * **`VIDEO_CHANGE_FRAME_RATE_STRATEGY_OFF`** — a display mode switch on TV-class hardware
 * costs 500–1500 ms of black, which is by far the most visible transition artefact. Never
 * worth it for a ten-second slot.
 *
 * **Never `stop()`, `clearVideoSurface()` or `setMediaItems()` at a boundary** — only
 * `seekTo(index, 0)` then `play()`. The surface keeps showing the previous frame across a
 * seek, so the transition is old frame to new frame with no black in between.
 *
 * Marked `@UnstableApi`: `setPauseAtEndOfMediaItems`, the load-control tuning and the
 * frame-rate strategy are all Media3 APIs that may change between versions. That is an
 * accepted, deliberate dependency rather than something to suppress — the library version is
 * pinned in the catalogue, and an upgrade should surface here so the transition behaviour is
 * re-verified on real hardware rather than assumed.
 *
 * **Images bypass the player entirely.** A dedicated `ImageView` needs no decoder, which
 * decouples still timing from the codec and — more usefully — turns every image slot into
 * free pre-roll time for the next video.
 */
@UnstableApi
class ExoPlayoutSurface(
    context: Context,
    private val videoPlane: SurfaceView,
    private val blackPlane: View,
    private val imagePlane: ImageView,
    private val log: PlayerLog,
    private val onDecoderError: (String) -> Unit,
    /** The info-screen plane (spec §6a). Absent, info slots show black. */
    private val infoPlane: InfoScreenView? = null,
    /**
     * Experimental: when set, video renders into this instead of [videoPlane]. A TextureView
     * is composited by the GPU, which honours a file's rotation flag; the Amlogic hardware
     * video layer behind a SurfaceView ignores it.
     */
    private val videoTexture: TextureView? = null,
) : PlayoutSurface {

    private val player: ExoPlayer = ExoPlayer.Builder(context)
        // The single most important setting in this class: nothing advances on its own.
        .setPauseAtEndOfMediaItems(true)
        .setLoadControl(
            DefaultLoadControl.Builder()
                // Files are local, so buffering is about decoder readiness, not network.
                .setBufferDurationsMs(2_000, 10_000, 500, 1_000)
                .build()
        )
        .build()
        .apply {
            if (videoTexture != null) setVideoTextureView(videoTexture) else setVideoSurfaceView(videoPlane)
            repeatMode = Player.REPEAT_MODE_OFF
            videoChangeFrameRateStrategy = C.VIDEO_CHANGE_FRAME_RATE_STRATEGY_OFF
            volume = 0f
            // Dropped frames are the one smoothness signal the decoder gives us; ExoPlayer
            // reports them in batches and whenever the renderer stops (D50 measures by them).
            addAnalyticsListener(object : AnalyticsListener {
                override fun onDroppedVideoFrames(
                    eventTime: AnalyticsListener.EventTime,
                    droppedFrames: Int,
                    elapsedMs: Long,
                ) {
                    log.w(TAG, "Dropped $droppedFrames video frame(s) in ${elapsedMs}ms")
                }
            })
            addListener(object : Player.Listener {
                override fun onPlayerError(error: PlaybackException) {
                    log.e(TAG, "Playback error: ${error.errorCodeName}", error)
                    onDecoderError(describe(error))
                    // An error leaves ExoPlayer IDLE, where the next slot's seekTo + play
                    // renders nothing: every later video would stay black until the next
                    // playlist change. Re-preparing lets the next slot decode afresh.
                    runCatching { this@apply.prepare() }
                        .onFailure { log.e(TAG, "Re-prepare after error failed", it) }
                }
            })
        }

    /**
     * Content hash -> position in the player's playlist.
     *
     * Keyed on the creative rather than the slot because a rotating booking plays several
     * files in one slot, and because two slots sharing a creative should share one entry.
     */
    private val videoItemIndex = mutableMapOf<String, Int>()

    override fun prepare(loop: Loop, fileFor: (MediaRef) -> File?) {
        videoItemIndex.clear()
        val items = mutableListOf<MediaItem>()

        // Every creative the loop can show, including the whole rotation list — otherwise
        // the second cycle of a rotating slot would find nothing to play.
        loop.requiredMedia()
            .filter { it.mediaType == MediaType.VIDEO }
            .forEach { ref ->
                val file = fileFor(ref) ?: return@forEach
                videoItemIndex[ref.contentHash.hex] = items.size
                items += MediaItem.fromUri(file.toURI().toString())
            }

        // The one place a full re-prepare happens. It costs roughly 200ms and occurs at most
        // a couple of times a month, at a loop boundary — not worth engineering around.
        player.setMediaItems(items, /* startIndex = */ 0, /* startPositionMs = */ 0)
        player.prepare()
        log.i(TAG, "Prepared loop ${loop.fingerprint} with ${items.size} video item(s)")
    }

    override fun showVideo(slotIndex: Int, ref: MediaRef) {
        val index = videoItemIndex[ref.contentHash.hex]
        if (index == null) {
            showBlack()
            return
        }
        hidePlanes()
        // seekTo + play, never setMediaItems: the surface retains the previous frame across
        // the seek, which is what removes the black flash between slots.
        if (player.currentMediaItemIndex != index || player.currentPosition > 0) {
            player.seekTo(index, 0)
        }
        player.playWhenReady = true
        player.play()
    }

    override fun showImage(slotIndex: Int, ref: MediaRef, file: File) {
        val bitmap = runCatching {
            ImageDecoder.decodeBitmap(ImageDecoder.createSource(file)) { decoder, _, _ ->
                // Hardware allocation keeps a 2160x3840 bitmap out of the Java heap, where
                // it would be about 33MB of ARGB_8888 on a 4GB box running for weeks.
                decoder.allocator = ImageDecoder.ALLOCATOR_HARDWARE
                decoder.isMutableRequired = false
            }
        }.getOrElse {
            log.e(TAG, "Failed to decode image ${ref.assetId}", it)
            showBlack()
            return
        }

        imagePlane.setImageBitmap(bitmap)
        imagePlane.alpha = 1f
        infoPlane?.visibility = View.GONE
        blackPlane.visibility = View.GONE
        player.pause()
    }

    /** 0 = silent, the default; 1 = the panel's configured level (D46). */
    fun setVolume(fraction: Float) {
        player.volume = fraction.coerceIn(0f, 1f)
    }

    override fun showInfo(slotIndex: Int, ref: MediaRef, config: InfoConfig) {
        val plane = infoPlane ?: run {
            showBlack()
            return
        }
        plane.visibility = View.VISIBLE
        plane.show(config)
        imagePlane.alpha = 0f
        blackPlane.visibility = View.GONE
        // Paused, not stopped: the next video can be pre-rolled behind this opaque plane.
        player.pause()
    }

    override fun showBlack() {
        imagePlane.alpha = 0f
        infoPlane?.visibility = View.GONE
        blackPlane.visibility = View.VISIBLE
        player.pause()
    }

    override fun recover() {
        // stop() releases the codec; prepare() opens a new one for the next seek + play.
        runCatching {
            player.stop()
            player.prepare()
        }.onFailure { log.e(TAG, "Recovery after a stalled slot failed", it) }
    }

    override fun preroll(slotIndex: Int, ref: MediaRef) {
        val index = videoItemIndex[ref.contentHash.hex] ?: return
        // Bring the next video to its first frame behind whatever is currently visible, and
        // leave it paused. The eventual transition is then a pure visibility flip.
        player.seekTo(index, 0)
        player.playWhenReady = false
    }

    override fun renderedPositionMs(): Long =
        runCatching { player.currentPosition }.getOrDefault(0L)

    override fun release() {
        // Released once, at process end. Creating a player per slot is the classic signage
        // leak: released codecs linger and the box eventually exhausts MediaCodec instances.
        player.release()
    }

    /**
     * Reaches the operator as `lastPlaybackError`: the code name alone (FAILED_RUNTIME_CHECK on
     * STG-RETAIL-01, 2026-10-31) says neither what failed nor in which file.
     */
    private fun describe(error: PlaybackException): String {
        val root = generateSequence(error.cause) { it.cause }.lastOrNull()
        val file = player.currentMediaItem?.localConfiguration?.uri?.lastPathSegment?.take(12)
        return listOfNotNull(
            error.errorCodeName,
            file?.let { "file $it" },
            root?.let { "${it.javaClass.simpleName}: ${it.message}" },
        ).joinToString(" | ").take(300)
    }

    private fun hidePlanes() {
        imagePlane.alpha = 0f
        infoPlane?.visibility = View.GONE
        blackPlane.visibility = View.GONE
    }

    private companion object { const val TAG = "ExoPlayoutSurface" }
}
