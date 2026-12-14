package hu.receptor.player.core.model.info

import kotlinx.serialization.Serializable

/**
 * The live data behind an info screen: `GET /api/player/info` (spec §6a).
 *
 * Receptor fetches and caches the upstream providers centrally; the player never calls BKK
 * or OpenWeather itself. Every block can be null — a provider down, no key configured, no
 * disruption near this screen — and a null block is left out of the screen entirely.
 *
 * Numbers are doubles even where the example shows integers: they come from upstream APIs
 * that send fractions, and a decoder that insisted on integers would drop the whole feed
 * over a temperature of 14.5.
 */
@Serializable
data class InfoFeed(
    val generatedAt: String? = null,
    val refreshAfterSec: Int = 60,
    val day: Day? = null,
    val weather: Weather? = null,
    val airQuality: AirQuality? = null,
    val transitAlerts: TransitAlerts? = null,
    val attributions: List<String> = emptyList(),
) {
    @Serializable
    data class Day(
        /** `yyyy-MM-dd`, so a stale feed can be told apart from today's. */
        val date: String,
        val label: String,
        val weekday: String,
        val nameDays: List<String> = emptyList(),
    )

    @Serializable
    data class Weather(
        val tempC: Double,
        val feelsLikeC: Double? = null,
        val minC: Double? = null,
        val maxC: Double? = null,
        val description: String = "",
        /** OpenWeather icon code, `01d`…`50n`. */
        val icon: String = "",
        val sunrise: String? = null,
        val sunset: String? = null,
    )

    @Serializable
    data class AirQuality(
        /** OpenWeather AQI, 1 (good) to 5 (very poor). */
        val index: Int,
        val label: String,
        val pm25: Double? = null,
        val pm10: Double? = null,
    )

    @Serializable
    data class TransitAlerts(val alerts: List<Alert> = emptyList())

    @Serializable
    data class Alert(
        val id: String,
        val title: String = "",
        val description: String? = null,
        val routes: List<Route> = emptyList(),
        val start: String? = null,
        val end: String? = null,
    )

    @Serializable
    data class Route(
        val name: String,
        val type: String = "",
        val color: String? = null,
        val textColor: String? = null,
    )
}
