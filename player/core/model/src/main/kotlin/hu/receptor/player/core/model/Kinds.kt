package hu.receptor.player.core.model

/**
 * What the playlist says a slot is.
 *
 * `EMPTY` is an unsold slot. Note it exists here but has no counterpart in [PlayLogKind] —
 * see that type for why.
 */
enum class SlotKind {
    DIRECT,
    PROGRAMMATIC,
    EMPTY;

    companion object {
        /** Unknown values map to [EMPTY]: an unrecognised slot is one we should not claim. */
        fun fromWire(raw: String): SlotKind = when (raw.lowercase()) {
            "direct" -> DIRECT
            "programmatic" -> PROGRAMMATIC
            else -> EMPTY
        }
    }
}

/**
 * What a play-log entry claims a slot was.
 *
 * **There is deliberately no `EMPTY` member.** The playlist emits `kind: "empty"`, but the
 * play-log endpoint's enum is `direct | programmatic | fallback`, and echoing `"empty"`
 * back 422s the *entire batch* — not just the offending entry. Omitting the member means
 * that value cannot be constructed, so the bug cannot be written.
 *
 * See docs/spec-notes.md §6.
 *
 * In v1 only [DIRECT] is ever emitted: empty and unfilled programmatic slots produce no
 * rows at all, by product decision.
 */
enum class PlayLogKind(val wire: String) {
    DIRECT("direct"),
    PROGRAMMATIC("programmatic"),
    FALLBACK("fallback"),
}

enum class MediaType {
    VIDEO,
    IMAGE,

    /**
     * An info screen (spec §6a): drawn by the player from a small JSON config plus a live
     * feed, rather than decoded from a file. Downloaded, verified, rotated and play-logged
     * like any other creative — only the rendering differs.
     */
    INFO;

    companion object {
        /**
         * `MediaAsset.mediaType` is a plain String column server-side with no enum
         * constraint, so an unexpected value is possible. Anything that is not explicitly
         * an image or an info screen is treated as video — the safer default, since the
         * video path handles a still frame correctly but the image path cannot decode a
         * stream.
         */
        fun fromWire(raw: String): MediaType = when {
            raw.equals("image", ignoreCase = true) -> IMAGE
            raw.equals("info", ignoreCase = true) -> INFO
            else -> VIDEO
        }
    }
}
