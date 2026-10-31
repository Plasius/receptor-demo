package hu.receptor.player.feature.playout

import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaFormat
import hu.receptor.player.core.common.PlayerLog

/**
 * One line on what this box can decode, for the diagnostics panel and the fleet script. Creatives
 * are Full HD H.264 (D56); what matters is whether H.264 is hardware-backed.
 */
object DecoderProbe {

    private const val TAG = "DecoderProbe"

    fun summary(log: PlayerLog = PlayerLog.NoOp): String {
        val infos = runCatching { MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.toList() }
            .getOrDefault(emptyList())
            .filter { !it.isEncoder }
        val text = "avc:${describe(infos, MediaFormat.MIMETYPE_VIDEO_AVC)}"
        log.i(TAG, "Decoder: $text")
        return text
    }

    private fun describe(infos: List<MediaCodecInfo>, mime: String): String {
        val candidates = infos.filter { info -> info.supportedTypes.any { it.equals(mime, true) } }
        return when {
            candidates.isEmpty() -> "none"
            candidates.any(::isHardware) -> "hw"
            else -> "sw"
        }
    }

    /**
     * `isHardwareAccelerated` is not always honest on AOSP builds, so the name prefixes are checked
     * too: `OMX.google.*` and `c2.android.*` are the platform's software codecs by convention.
     */
    private fun isHardware(info: MediaCodecInfo): Boolean {
        val name = info.name.lowercase()
        if (name.startsWith("omx.google.") || name.startsWith("c2.android.")) return false
        return runCatching { info.isHardwareAccelerated }.getOrDefault(true)
    }
}
