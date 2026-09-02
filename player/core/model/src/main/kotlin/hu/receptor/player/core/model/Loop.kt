package hu.receptor.player.core.model

import java.security.MessageDigest

/**
 * What a slot actually puts on screen, after resolving the playlist's `media` /
 * `fallbackMedia` / neither.
 */
sealed interface ResolvedItem {
    data class Media(val ref: MediaRef) : ResolvedItem
    data object Black : ResolvedItem
}

/**
 * One slot of the loop, already resolved.
 *
 * [item] is `media ?: fallbackMedia ?: Black`, applied uniformly regardless of [kind].
 * That uniformity matters: the server can return `kind: "direct"` with `media: null` (a
 * booking with no bound creative) alongside a non-null `fallbackMedia`, which the spec
 * document's example does not suggest is possible. Resolving uniformly makes that data
 * rather than a special branch. See docs/spec-notes.md §5.
 *
 * [kind] is then used only to classify play-log rows, never to decide what to render.
 */
data class LoopSlot(
    val slotIndex: Int,
    val startOffsetSec: Int,
    val durationSec: Int,
    val kind: SlotKind,
    val bookingId: String?,
    val campaignId: String?,
    /** The slot's own creative, if the booking has one. Null on empty/programmatic slots. */
    val media: MediaRef?,
    /** The network house creative, non-null only when [media] is null. */
    val fallbackMedia: MediaRef?,
) {
    val item: ResolvedItem
        get() = (media ?: fallbackMedia)?.let { ResolvedItem.Media(it) } ?: ResolvedItem.Black

    /**
     * Whether this slot produces a play-log row.
     *
     * Only a direct slot playing its own booked creative counts. Empty slots and unfilled
     * programmatic slots produce nothing (product decision). A direct slot whose booking
     * has *no* creative also produces nothing: that booking genuinely delivered nothing,
     * and recording the house creative as delivered would corrupt the 97% delivery
     * evidence. It raises a local anomaly instead.
     */
    val isReportable: Boolean
        get() = kind == SlotKind.DIRECT && media != null
}

/**
 * A complete, playable loop. Immutable by construction: the running loop is never mutated
 * in place, only swapped atomically once every asset it needs is local and verified.
 */
data class Loop(
    val fingerprint: LoopFingerprint,
    val playlistVersion: PlaylistVersion,
    val slotCount: Int,
    val slotDurationSec: Int,
    val loopDurationSec: Int,
    val slots: List<LoopSlot>,
) {
    val loopDurationMs: Long get() = loopDurationSec * 1000L

    /** Every distinct creative this loop needs on disk before it may be played. */
    fun requiredMedia(): List<MediaRef> =
        slots.flatMap { listOfNotNull(it.media, it.fallbackMedia) }
            .distinctBy { it.contentHash.hex }
}

/**
 * A locally computed identity for a loop, covering everything that should trigger a swap.
 *
 * Necessary because the server's `playlistVersion` **excludes `fallbackMedia`**: the
 * network's house creative can change with no version bump, and a client that gated on
 * `playlistVersion` alone would never fetch it. See docs/spec-notes.md §4.
 *
 * This costs no extra bandwidth. The 300 s poll already returns the whole body; the bug it
 * prevents is *discarding* that body when the version happens to be unchanged.
 *
 * `playlistVersion` remains what we send the server. This is only ever local.
 */
@JvmInline
value class LoopFingerprint(val value: String) {
    override fun toString(): String = value

    companion object {
        fun of(playlistVersion: PlaylistVersion, slots: List<LoopSlot>): LoopFingerprint {
            val canonical = buildString {
                append(playlistVersion.raw)
                slots.sortedBy { it.slotIndex }.forEach { slot ->
                    append('|')
                    append(slot.slotIndex)
                    append(':')
                    append(slot.fallbackMedia?.contentHash?.hex ?: "-")
                }
            }
            val digest = MessageDigest.getInstance("SHA-256")
                .digest(canonical.toByteArray(Charsets.UTF_8))
            return LoopFingerprint(digest.joinToString("") { "%02x".format(it) })
        }
    }
}
