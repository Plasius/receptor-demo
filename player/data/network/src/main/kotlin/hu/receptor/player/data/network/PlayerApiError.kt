package hu.receptor.player.data.network

/**
 * Every way a player API call can fail, as a closed set.
 *
 * The distinctions here are not cosmetic — each one drives different behaviour, and
 * collapsing them is how a fleet ends up with black screens. In particular [DeviceInactive]
 * must never stop playout, and [ClockNotPlausible] must not be counted as a network or
 * auth failure.
 */
sealed class PlayerApiError(message: String, cause: Throwable? = null) :
    Exception(message, cause) {

    /** 401 — missing, invalid or revoked secret. The unit needs re-registering. */
    data object Unauthorized : PlayerApiError("Invalid or revoked device credential")

    /**
     * 403 — the operator deactivated this device.
     *
     * Deliberately NOT fatal to playout. A black 55" screen in a public underpass is a
     * visible failure an operator cannot undo remotely; a deactivated unit still showing
     * last week's loop is recoverable. Back off, keep heartbeating slowly so the box is
     * visibly alive, keep playing.
     */
    data object DeviceInactive : PlayerApiError("Device is deactivated")

    /** 404 — unknown media id. The asset is gone server-side; do not retry-storm. */
    data object NotFound : PlayerApiError("Unknown resource")

    /** 409 — registration token already consumed. */
    data object RegistrationTokenUsed : PlayerApiError("Registration token already used")

    /** 410 — registration token expired (7-day TTL). */
    data object RegistrationTokenExpired : PlayerApiError("Registration token expired")

    /**
     * 422 — schema violation. For a play-log batch this rejects EVERY entry, not just the
     * bad one, so the uploader bisects to find the offender rather than dropping the lot.
     */
    data class Validation(val issues: List<String>) :
        PlayerApiError("Invalid request body: ${issues.joinToString("; ")}")

    /** 503 — the media row exists but the file is missing from server storage. */
    data object MediaFileMissing : PlayerApiError("Media file missing from storage")

    data class Server(val code: Int, val body: String?) :
        PlayerApiError("Server error $code${body?.let { ": $it" } ?: ""}")

    data class Transport(override val cause: Throwable) :
        PlayerApiError("Network failure: ${cause.message}", cause)

    /**
     * The device clock is implausible, so TLS cannot succeed yet — a dead-RTC box boots to
     * 1970 and every certificate reads as not-yet-valid. Held separately so it is not
     * miscounted as an auth or network problem, which is what sends debugging astray.
     */
    data object ClockNotPlausible : PlayerApiError("Device clock not yet plausible")

    /** No server URL provisioned, or no device secret stored yet. */
    data object NotProvisioned : PlayerApiError("Device is not provisioned")
}
