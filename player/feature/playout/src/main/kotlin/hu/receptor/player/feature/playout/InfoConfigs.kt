package hu.receptor.player.feature.playout

import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.model.Loop
import hu.receptor.player.core.model.MediaRef
import hu.receptor.player.core.model.MediaType
import hu.receptor.player.core.model.info.InfoConfig
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/**
 * Parsed info-screen configs, keyed by content hash.
 *
 * Content-addressed, so an entry never goes stale: a changed config is a different hash. The
 * point is *where* the parsing happens — [preload] runs off the main thread once a loop's
 * downloads are verified, so the slot boundary only ever does a map lookup.
 */
class InfoConfigs(private val log: PlayerLog = PlayerLog.NoOp) {

    private val parsed = ConcurrentHashMap<String, InfoConfig.Result>()

    /** Reads and parses every info creative in [loop]. Call off the main thread. */
    fun preload(loop: Loop, fileFor: (MediaRef) -> File?) {
        loop.requiredMedia()
            .filter { it.mediaType == MediaType.INFO }
            .forEach { ref ->
                when (val result = resultFor(ref, fileFor)) {
                    is InfoConfig.Result.Ok -> Unit
                    else -> log.w(TAG, "Info creative ${ref.assetId} cannot be drawn: $result")
                }
            }
    }

    /**
     * The config for [ref]. A miss falls back to reading the file — a few hundred bytes, and
     * only reachable if [preload] was skipped — rather than showing black for a screen that
     * is sitting on disk.
     */
    fun resultFor(ref: MediaRef, fileFor: (MediaRef) -> File?): InfoConfig.Result {
        parsed[ref.contentHash.hex]?.let { return it }
        val file = fileFor(ref)
            ?: return InfoConfig.Result.Invalid("${ref.assetId} is not on disk") // not cached: may arrive
        val result = runCatching { InfoConfig.parse(file.readBytes()) }
            .getOrElse { InfoConfig.Result.Invalid("unreadable: ${it.message}") }
        parsed[ref.contentHash.hex] = result
        return result
    }

    private companion object {
        const val TAG = "InfoConfigs"
    }
}
