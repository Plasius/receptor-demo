package hu.receptor.player.core.model

/**
 * A creative referenced by a playlist slot: enough to fetch it, verify it and play it.
 *
 * [assetId] is carried verbatim from the playlist and is used for exactly two things —
 * building the download URL, and reporting `mediaAssetId` in the play log. It is never a
 * cache key. The cache is keyed on [contentHash] alone, so two assets sharing bytes are
 * stored once, and a server that ever broke its own immutability promise would correctly
 * be treated as serving a new object.
 *
 * The server does not validate `mediaAssetId` on the way in (unlike `bookingId`), which is
 * exactly why this must be the literal id the playlist gave us, never one reconstructed.
 * See docs/spec-notes.md §12.
 */
data class MediaRef(
    val assetId: String,
    val contentHash: ContentHash,
    val mediaType: MediaType,
    val mimeType: String,
    val sizeBytes: Long,
    val declaredDurationSec: Int,
    val widthPx: Int,
    val heightPx: Int,
)
