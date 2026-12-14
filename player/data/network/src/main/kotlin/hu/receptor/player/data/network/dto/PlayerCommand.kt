package hu.receptor.player.data.network.dto

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive

/**
 * A one-off instruction the server hands back in a heartbeat response.
 *
 * Parsed leniently, and that is the whole design: the heartbeat is the unit's lifeline, the
 * only channel that reports it alive and the only one that can deliver an instruction at all.
 * A command type this build does not know, a missing field, or an outright malformed entry
 * must cost exactly that entry — never the heartbeat. So nothing here throws: unreadable
 * entries are dropped and the rest of the response is used.
 */
sealed interface PlayerCommand {

    /** The server's identifier for this request, and the key the player de-duplicates on. */
    val requestId: String

    /**
     * Capture what is on the screen right now and upload it.
     *
     * [width] and [height] are a bounding box rather than an exact size. The fleet's screens
     * are portrait 4K; honouring a landscape request literally would hand the operator a
     * squashed image of a portrait screen.
     */
    data class Screenshot(
        override val requestId: String,
        val width: Int,
        val height: Int,
    ) : PlayerCommand

    /**
     * Set this screen's sound level, 0..100 (0 = silent), as an operator chose it in Receptor.
     *
     * A one-off command rather than a value the player enforces: a technician's remote change
     * in the maintenance window must stand until the next deliberate change, wherever it
     * comes from. The player reports the level it is at, and the last [requestId] it applied,
     * in every heartbeat — which is how the server knows to stop sending it.
     */
    data class SetVolume(
        override val requestId: String,
        val percent: Int,
    ) : PlayerCommand

    /**
     * Set this screen's backlight, 10..100 percent, as an operator chose it in Receptor.
     * Same lifecycle as [SetVolume]: applied once, stored, re-applied at start, echoed back.
     * The floor is 10 so a screen can never be blacked out by mistake; the server enforces
     * it too, and a lower value that slips through is raised to it rather than dropped.
     */
    data class SetBrightness(
        override val requestId: String,
        val percent: Int,
    ) : PlayerCommand

    /**
     * Reboot the unit now, from the Reboot button in Receptor. The player checks for an app
     * update about a minute after it comes back, instead of the usual 5–35 minutes, so the
     * button is also the fast way to land a release on one screen.
     */
    data class Reboot(override val requestId: String) : PlayerCommand

    /** Send the player's recent log, so a fault can be read without a site visit (D57). */
    data class UploadLog(override val requestId: String) : PlayerCommand

    companion object {
        const val TYPE_UPLOAD_LOG = "uploadLog"
        const val TYPE_SCREENSHOT = "screenshot"
        const val TYPE_SET_VOLUME = "setVolume"
        const val TYPE_SET_BRIGHTNESS = "setBrightness"
        const val TYPE_REBOOT = "reboot"
        const val MIN_BRIGHTNESS = 10
        const val DEFAULT_WIDTH = 320
        const val DEFAULT_HEIGHT = 180

        /** Small enough to stay cheap on a quad A55, large enough to read a creative. */
        const val MIN_DIMENSION = 32
        const val MAX_DIMENSION = 1920

        fun parseAll(raw: List<JsonElement>): List<PlayerCommand> = raw.mapNotNull(::parse)

        private fun parse(element: JsonElement): PlayerCommand? {
            val obj = element as? JsonObject ?: return null
            val type = obj.string("type") ?: return null
            val requestId = obj.string("requestId")?.takeIf { it.isNotBlank() } ?: return null
            if (type == TYPE_SET_VOLUME) {
                // No default: a volume command without a valid level is dropped, never guessed.
                val percent = runCatching { obj["percent"]?.jsonPrimitive?.intOrNull }.getOrNull()
                    ?.takeIf { it in 0..100 } ?: return null
                return SetVolume(requestId, percent)
            }
            if (type == TYPE_REBOOT) return Reboot(requestId)
            if (type == TYPE_UPLOAD_LOG) return UploadLog(requestId)
            if (type == TYPE_SET_BRIGHTNESS) {
                val percent = runCatching { obj["percent"]?.jsonPrimitive?.intOrNull }.getOrNull()
                    ?.takeIf { it in 0..100 } ?: return null
                return SetBrightness(requestId, percent.coerceAtLeast(MIN_BRIGHTNESS))
            }
            if (type != TYPE_SCREENSHOT) return null
            return Screenshot(
                requestId = requestId,
                width = obj.dimension("width", DEFAULT_WIDTH),
                height = obj.dimension("height", DEFAULT_HEIGHT),
            )
        }

        private fun JsonObject.string(key: String): String? =
            runCatching { this[key]?.jsonPrimitive?.content }.getOrNull()
                // A JSON boolean reads as the string "true" through jsonPrimitive.content,
                // which would make `"type": true` look like a type name.
                ?.takeIf { runCatching { this[key]?.jsonPrimitive?.booleanOrNull }.getOrNull() == null }

        private fun JsonObject.dimension(key: String, fallback: Int): Int =
            (runCatching { this[key]?.jsonPrimitive?.intOrNull }.getOrNull() ?: fallback)
                .coerceIn(MIN_DIMENSION, MAX_DIMENSION)
    }
}
