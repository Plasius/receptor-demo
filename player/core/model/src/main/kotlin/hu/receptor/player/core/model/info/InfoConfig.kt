package hu.receptor.player.core.model.info

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * The body of an info-screen creative (spec §6a): which template to draw and what to put
 * in it. A few hundred bytes, downloaded and hash-verified like any creative, parsed once.
 */
@Serializable
data class InfoConfig(
    val template: String,
    val version: Int,
    val title: String = "",
    val panels: List<String> = emptyList(),
    val qr: Qr? = null,
) {
    @Serializable
    data class Qr(val url: String, val label: String)

    /**
     * The panels this build can draw, in the configured order. An unknown panel name is
     * skipped rather than failing the whole screen: a newer server may add panels before
     * the fleet has updated, and the rest of the screen is still worth showing.
     */
    val knownPanels: List<InfoPanel>
        get() = panels.mapNotNull(InfoPanel::fromWire).distinct()

    sealed interface Result {
        data class Ok(val config: InfoConfig) : Result

        /** Well-formed, but a template or version this build cannot draw. */
        data class Unsupported(val reason: String) : Result

        /** Not a config at all. */
        data class Invalid(val reason: String) : Result
    }

    companion object {
        const val TEMPLATE_BUDAPEST = "budapest-info"
        const val SUPPORTED_VERSION = 1

        private val json = Json { ignoreUnknownKeys = true }

        /**
         * Never throws. An unknown template is a normal, survivable state — the server is
         * allowed to be ahead of the player — so it comes back as a value the caller turns
         * into black plus an anomaly, not as an exception that could take playout down.
         */
        fun parse(bytes: ByteArray): Result = try {
            val config = json.decodeFromString(serializer(), bytes.toString(Charsets.UTF_8))
            when {
                config.template != TEMPLATE_BUDAPEST ->
                    Result.Unsupported("unknown template '${config.template}'")
                config.version != SUPPORTED_VERSION ->
                    Result.Unsupported("template ${config.template} version ${config.version} not supported")
                else -> Result.Ok(config)
            }
        } catch (e: Exception) {
            Result.Invalid(e.message?.take(200) ?: e.javaClass.simpleName)
        }
    }
}

enum class InfoPanel(val wire: String) {
    DAY("day"),
    WEATHER("weather"),
    AIR_QUALITY("airQuality"),
    TRANSIT_ALERTS("transitAlerts"),
    QR("qr");

    companion object {
        fun fromWire(raw: String): InfoPanel? = entries.firstOrNull { it.wire == raw }
    }
}
