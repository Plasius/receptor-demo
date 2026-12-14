package hu.receptor.player.data.network

/**
 * What the server said about one screenshot upload.
 *
 * A closed set rather than [PlayerApiError] because the same status codes mean different
 * things on this endpoint: a 409 during registration means the token was consumed, while a
 * 409 here means the operator already has an image, or stopped waiting. Mapping them through
 * one shared table would make a stale screenshot look like a credential problem.
 */
sealed interface ScreenshotUpload {

    data class Accepted(val capturedAt: String?) : ScreenshotUpload

    /** 409 — already fulfilled, expired, or superseded by a newer request. Drop it. */
    data object AlreadyHandled : ScreenshotUpload

    /** 413 — too large for the server. Worth exactly one smaller re-encode. */
    data object TooLarge : ScreenshotUpload

    /** 422 — the server rejected the request itself. Retrying cannot help. */
    data class Rejected(val detail: String?) : ScreenshotUpload

    /** 401 — the credential is dead; the heartbeat loop handles recovery. */
    data object CredentialRejected : ScreenshotUpload

    /** Transport failure or 5xx. The command is redelivered by heartbeat while it lives. */
    data class Retry(val reason: String) : ScreenshotUpload
}
