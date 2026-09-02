package hu.receptor.player.core.model

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder

/**
 * The SHA-256 of a media asset's bytes, normalised to bare lowercase hex.
 *
 * This type exists because the playlist response carries two hash-shaped strings in two
 * different formats: `media.contentHash` is bare hex, while `playlistVersion` in the very
 * same object is `sha256:`-prefixed. Confusing them would break the cache silently — every
 * lookup would miss and every poll would re-download. Modelling them as distinct types
 * makes that mistake unrepresentable rather than something to remember.
 *
 * See docs/spec-notes.md §1.
 *
 * Parsing is deliberately tolerant of three input shapes, because all three occur:
 *   - `9f86d081…`           the playlist's `contentHash`
 *   - `"9f86d081…"`         the `ETag` header, with its quotes
 *   - `sha256:9f86d081…`    what docs/player-api.md claims, and what the server might
 *                           one day actually send
 *
 * Storage is always bare lowercase hex, which is also the on-disk cache filename.
 */
@Serializable(with = ContentHashSerializer::class)
@JvmInline
value class ContentHash private constructor(val hex: String) {

    override fun toString(): String = hex

    companion object {
        const val LENGTH = 64
        private const val PREFIX = "sha256:"

        /** @throws IllegalArgumentException if [raw] is not a SHA-256 in a known shape. */
        fun parse(raw: String): ContentHash =
            parseOrNull(raw) ?: throw IllegalArgumentException(
                "Not a SHA-256 content hash: '${raw.take(80)}'"
            )

        fun parseOrNull(raw: String): ContentHash? {
            var s = raw.trim()
            if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
                s = s.substring(1, s.length - 1)
            }
            if (s.startsWith(PREFIX, ignoreCase = true)) {
                s = s.substring(PREFIX.length)
            }
            s = s.lowercase()
            if (s.length != LENGTH) return null
            if (!s.all { it in '0'..'9' || it in 'a'..'f' }) return null
            return ContentHash(s)
        }
    }
}

internal object ContentHashSerializer : KSerializer<ContentHash> {
    override val descriptor: SerialDescriptor =
        PrimitiveSerialDescriptor("ContentHash", PrimitiveKind.STRING)

    override fun serialize(encoder: Encoder, value: ContentHash) =
        encoder.encodeString(value.hex)

    // Fails loudly on a malformed hash. Rejecting the whole playlist is the conservative
    // outcome: the screen keeps playing the last good loop, which beats caching bytes we
    // cannot verify.
    override fun deserialize(decoder: Decoder): ContentHash =
        ContentHash.parse(decoder.decodeString())
}
