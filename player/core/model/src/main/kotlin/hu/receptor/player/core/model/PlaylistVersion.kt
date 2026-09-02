package hu.receptor.player.core.model

import kotlinx.serialization.Serializable

/**
 * The server's opaque identifier for a resolved playlist.
 *
 * Deliberately *not* a [ContentHash], even though the server currently formats it as
 * `sha256:<hex>`. It is never parsed, never stripped, compared only by exact string
 * equality, and echoed back to the heartbeat verbatim. Treating it as structured data
 * would invite the very confusion [ContentHash]'s doc comment describes.
 *
 * Note what it does NOT cover: the server hashes only loop geometry plus, per slot,
 * `[slotIndex, kind, bookingId, media.contentHash, durationSec]`. `fallbackMedia` is
 * excluded, so the network's house creative can change with no version bump. That gap is
 * closed locally by [LoopFingerprint] — see docs/spec-notes.md §4.
 */
@JvmInline
@Serializable
value class PlaylistVersion(val raw: String) {
    override fun toString(): String = raw
}
