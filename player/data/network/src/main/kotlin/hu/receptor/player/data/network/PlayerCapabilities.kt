package hu.receptor.player.data.network

/**
 * What this build can render, announced on every playlist request (spec §6a).
 *
 * The server uses it to decide what to send: a player that does not list `info-v1` never
 * receives info items — its slot falls back to the house creative — so this header is what
 * turns the feature on. A comma-separated list, so later capabilities simply append.
 */
object PlayerCapabilities {
    const val HEADER = "X-Player-Capabilities"
    const val INFO_V1 = "info-v1"

    val supported: List<String> = listOf(INFO_V1)

    val headerValue: String get() = supported.joinToString(",")
}
