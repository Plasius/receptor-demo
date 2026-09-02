package hu.receptor.player.core.time

/**
 * Guards against the dead-RTC boot trap.
 *
 * An AOSP box whose real-time clock has no battery boots to 1970. Every HTTPS call then
 * fails certificate validation — the certificate is "not yet valid" — until NTP syncs.
 * The resulting errors look exactly like network or auth failures, which sends whoever is
 * debugging it in entirely the wrong direction, and on a 24/7 fleet it is a real failure
 * mode rather than a curiosity.
 *
 * So before the first HTTPS call, check the clock is at least plausible. Failures while
 * the clock is insane are not counted as auth or network errors, and not retried on the
 * normal backoff.
 */
object ClockSanity {

    /**
     * Any time before this is definitely wrong. Set to the app's build epoch at packaging
     * time; the constant here is the floor for development builds — the app cannot have
     * been built before the project existed.
     */
    const val SANE_EPOCH_FLOOR_MS: Long = 1_756_000_000_000L // 2025-08-24T02:26:40Z

    /** Guards against a clock set absurdly far forward, which breaks TLS the other way. */
    private const val SANE_EPOCH_CEILING_MS: Long = 4_102_444_800_000L // 2100-01-01

    fun isPlausible(nowMs: Long, floorMs: Long = SANE_EPOCH_FLOOR_MS): Boolean =
        nowMs in floorMs until SANE_EPOCH_CEILING_MS
}
