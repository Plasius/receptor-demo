package hu.receptor.player.feature.playout

import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaFormat
import hu.receptor.player.core.common.PlayerLog

/** What one codec on this box can actually do. */
data class CodecProfile(
    val mime: String,
    val codecName: String,
    val isHardware: Boolean,
    /** 2160x3840 — how the fleet's panels are mounted. */
    val supportsPortrait4k: Boolean,
    /** 3840x2160 — the panel's native orientation. */
    val supportsLandscape4k: Boolean,
    val maxSupportedInstances: Int,
    val maxFrameRateAt4k: Double,
)

enum class PlayoutMode {
    /** One decoder, transitions by seek. The only mode implemented in v1. */
    SINGLE_DECODER,

    /**
     * Two decoders alternating, for genuinely gapless transitions.
     *
     * Not implemented. It is the largest hardware risk in the app — two concurrent 4K
     * decoders on a quad Cortex-A55 plus TextureView GPU composition — for a benefit that
     * single-decoder playout with image pre-roll largely already delivers. The probe reports
     * whether it would even be possible, so the decision can be made from measurement on a
     * real 55DM66D rather than from optimism.
     */
    DUAL_AB,
}

data class DecoderCapabilities(
    val avc: CodecProfile?,
    val hevc: CodecProfile?,
    val recommendedMode: PlayoutMode,
    val notes: List<String>,
) {
    /**
     * Whether 4K video can be decoded in hardware at all.
     *
     * False is a content problem, not a reason to fall back to software: a software 4K
     * decode on this SoC would run at a few frames per second and starve everything else.
     * The correct response is black plus an error count, not a slideshow.
     */
    val canPlay4k: Boolean get() = avc?.supportsPortrait4k == true || hevc?.supportsPortrait4k == true

    /**
     * Short enough to read at a glance on the diagnostics panel.
     *
     * What an operator needs is whether each codec is hardware-backed and whether 4K is
     * supported — not codec vendor names. The full detail goes to the log at startup, where
     * there is room for it.
     */
    fun summary(): String = buildString {
        append(if (recommendedMode == PlayoutMode.SINGLE_DECODER) "1×dec" else "2×dec")
        append(" avc:").append(describe(avc))
        append(" hevc:").append(describe(hevc))
    }

    private fun describe(profile: CodecProfile?): String = when {
        profile == null -> "none"
        !profile.isHardware -> "sw"
        !profile.supportsPortrait4k -> "hw!4k"
        else -> "hw4k"
    }

    /** The full picture, for the log and for the fleet record. */
    fun detail(): String = buildString {
        append("mode=$recommendedMode")
        avc?.let { append(" avc=${it.codecName}(${it.maxSupportedInstances}x, hw=${it.isHardware})") }
        hevc?.let { append(" hevc=${it.codecName}(${it.maxSupportedInstances}x, hw=${it.isHardware})") }
        if (notes.isNotEmpty()) append(" notes=${notes.joinToString("; ")}")
    }
}

/**
 * Asks the platform what this particular box can decode.
 *
 * Run once and cached, because it is the sort of thing that varies between firmware builds
 * and cannot be assumed from a spec sheet. The result belongs in the fleet record: knowing
 * that a unit advertises HEVC, or only one 4K decoder instance, is what turns "the video
 * stutters on that screen" from a mystery into a lookup.
 *
 * A caveat worth stating in the code, because it is easy to get wrong:
 * `getMaxSupportedInstances()` is codec-wide and reported for the codec's *advertised
 * maximum* resolution. A codec claiming eight instances may still fail to open two at
 * 2160x3840. So a count of two or more is a **necessary** condition for dual-decoder
 * playout, never a sufficient one — which is one more reason v1 does not attempt it.
 */
object DecoderProbe {

    private const val TAG = "DecoderProbe"
    const val WIDTH_PORTRAIT = 2160
    const val HEIGHT_PORTRAIT = 3840

    fun probe(log: PlayerLog = PlayerLog.NoOp): DecoderCapabilities {
        val notes = mutableListOf<String>()
        val avc = bestDecoderFor(MediaFormat.MIMETYPE_VIDEO_AVC, notes)
        val hevc = bestDecoderFor(MediaFormat.MIMETYPE_VIDEO_HEVC, notes)

        if (avc == null) notes += "no H.264 decoder found"
        if (hevc == null) notes += "no H.265 decoder — creatives must be H.264"
        if (avc?.isHardware == false) notes += "H.264 decoder is software; 4K will not keep up"

        val capabilities = DecoderCapabilities(
            avc = avc,
            hevc = hevc,
            // Always SINGLE_DECODER in v1. The probe records what dual mode *would* need so
            // the decision rests on measurement, not on a guess.
            recommendedMode = PlayoutMode.SINGLE_DECODER,
            notes = notes,
        )
        log.i(TAG, "Decoder capabilities: ${capabilities.detail()}")
        return capabilities
    }

    private fun bestDecoderFor(mime: String, notes: MutableList<String>): CodecProfile? {
        val list = MediaCodecList(MediaCodecList.REGULAR_CODECS)
        val candidates = list.codecInfos
            .filter { !it.isEncoder && it.supportedTypes.any { t -> t.equals(mime, true) } }

        // Hardware first: a software decoder is not a usable fallback at 4K.
        val ordered = candidates.sortedByDescending { isHardware(it) }

        for (info in ordered) {
            val caps = runCatching { info.getCapabilitiesForType(mime) }.getOrNull() ?: continue
            val video = caps.videoCapabilities ?: continue

            val portrait = runCatching {
                video.isSizeSupported(WIDTH_PORTRAIT, HEIGHT_PORTRAIT)
            }.getOrDefault(false)
            val landscape = runCatching {
                video.isSizeSupported(HEIGHT_PORTRAIT, WIDTH_PORTRAIT)
            }.getOrDefault(false)

            if (portrait && !landscape) notes += "${info.name}: portrait-only 4K"
            if (landscape && !portrait) {
                // Common: decoders advertise maxima in landscape. The stream usually still
                // decodes, but it is worth recording rather than discovering in the field.
                notes += "${info.name}: advertises 4K landscape only"
            }

            val fps = runCatching {
                video.getSupportedFrameRatesFor(WIDTH_PORTRAIT, HEIGHT_PORTRAIT).upper.toDouble()
            }.getOrDefault(0.0)

            return CodecProfile(
                mime = mime,
                codecName = info.name,
                isHardware = isHardware(info),
                supportsPortrait4k = portrait,
                supportsLandscape4k = landscape,
                maxSupportedInstances = runCatching { caps.maxSupportedInstances }.getOrDefault(1),
                maxFrameRateAt4k = fps,
            )
        }
        return null
    }

    /**
     * `isHardwareAccelerated` exists only from API 29 and is not always honest on AOSP
     * builds, so the name prefixes are checked too — `OMX.google.*` and `c2.android.*` are
     * the platform's software codecs by convention.
     */
    private fun isHardware(info: MediaCodecInfo): Boolean {
        val name = info.name.lowercase()
        if (name.startsWith("omx.google.") || name.startsWith("c2.android.")) return false
        // Below API 29 the name prefix is the only signal there is.
        if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.Q) return true
        return runCatching { info.isHardwareAccelerated }.getOrDefault(true)
    }
}
