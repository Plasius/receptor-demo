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
    /**
     * Every creative this booking rotates through, in order, when it has more than one.
     *
     * Empty for an ordinary single-creative slot. When populated, the player advances one
     * step per loop cycle — which is what the operator is promised in the booking UI
     * ("hálózati hurokként váltva a következőre") and what server-side rotation cannot
     * deliver, because the server can only change its answer when the player polls, every
     * 300 seconds. See docs/spec-notes.md §16.
     */
    val mediaRotation: List<MediaRef> = emptyList(),
    /** Loop cycles each rotation item holds before advancing. 1 = change every loop. */
    val mediaRotationLoops: Int = 1,
) {

    /**
     * The creative to show at [wallClockMs], for a loop of [loopDurationSec].
     *
     * Rotation is resolved on the player because only the player can see a loop complete —
     * the server can change its answer no sooner than the next poll, which is five loops
     * away at the default cadence.
     *
     * It is keyed on the **server-corrected wall clock**, not on a device-local cycle
     * counter, so every screen on a network shows the same creative at the same moment. A
     * device-local counter would phase-shift with whenever each unit happened to anchor its
     * loop, and a network sold as one inventory unit would then be showing two different
     * adverts simultaneously.
     *
     * Falls back to the single creative, then the house creative, then black, so a slot
     * without rotation behaves exactly as before.
     */
    fun itemAt(wallClockMs: Long, loopDurationSec: Int): ResolvedItem {
        if (mediaRotation.isEmpty() || loopDurationSec <= 0) return item
        val holdFor = mediaRotationLoops.coerceAtLeast(1)
        val cycleNumber = Math.floorDiv(wallClockMs / 1000, loopDurationSec.toLong())
        val index = Math.floorMod(cycleNumber / holdFor, mediaRotation.size.toLong()).toInt()
        return ResolvedItem.Media(mediaRotation[index])
    }

    /** The creative actually shown, for play-log attribution. Null when the slot is black. */
    fun mediaAt(wallClockMs: Long, loopDurationSec: Int): MediaRef? =
        (itemAt(wallClockMs, loopDurationSec) as? ResolvedItem.Media)?.ref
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

    /**
     * Every distinct creative this loop needs on disk before it may be played.
     *
     * Includes the whole rotation list, not just the current item: a loop is only safe to
     * swap to once *every* creative it will show is local, or the second cycle would find a
     * missing file and show black.
     */
    fun requiredMedia(): List<MediaRef> =
        slots.flatMap { listOfNotNull(it.media, it.fallbackMedia) + it.mediaRotation }
            .distinctBy { it.contentHash.hex }

    /**
     * Whether anything this loop can show is an info screen — and so whether the live info
     * feed is worth fetching at all. A unit with no info slot never makes that request.
     */
    fun hasInfo(): Boolean = requiredMedia().any { it.mediaType == MediaType.INFO }

    /** The same slots and timing, whatever the version string says: playing either is identical. */
    fun sameContentAs(other: Loop): Boolean =
        loopDurationSec == other.loopDurationSec && slots == other.slots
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
                    // The rotation list is part of the loop's identity too. The server's
                    // playlistVersion covers only the *current* item, so a change to the
                    // other creatives in a rotation would otherwise go unnoticed.
                    // Membership, per the contract: the set of creatives and how long each
                    // holds. The cursor moving within an unchanged rotation is local and
                    // must not read as a playlist change.
                    slot.mediaRotation.forEach { ref ->
                        append(',').append(ref.contentHash.hex)
                    }
                    if (slot.mediaRotation.isNotEmpty()) {
                        append('x').append(slot.mediaRotationLoops)
                    }
                }
            }
            val digest = MessageDigest.getInstance("SHA-256")
                .digest(canonical.toByteArray(Charsets.UTF_8))
            return LoopFingerprint(digest.joinToString("") { "%02x".format(it) })
        }
    }
}
