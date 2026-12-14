package hu.receptor.player.core.model.info

import com.google.common.truth.Truth.assertThat
import org.junit.Test
import java.time.ZonedDateTime

class InfoLayoutTest {

    private val all = InfoConfig(
        template = "budapest-info", version = 1, title = "Budapest ma",
        panels = listOf("day", "weather", "airQuality", "transitAlerts", "qr"),
        qr = InfoConfig.Qr("https://example.com", "Hirdessen nálunk"),
    )

    private val day = InfoFeed.Day("2026-10-06", "2026. október 6.", "kedd", listOf("Brúnó"))
    private val weather = InfoFeed.Weather(tempC = 14.0, description = "tiszta égbolt", icon = "01n")
    private val air = InfoFeed.AirQuality(index = 2, label = "Jó")
    private val alerts = InfoFeed.TransitAlerts(listOf(InfoFeed.Alert(id = "a1", title = "megállóáthelyezés")))

    private fun feed(
        weather: InfoFeed.Weather? = this.weather,
        air: InfoFeed.AirQuality? = this.air,
        transit: InfoFeed.TransitAlerts? = alerts,
    ) = InfoFeed(day = day, weather = weather, airQuality = air, transitAlerts = transit)

    @Test fun `draws the configured panels in the configured order`() {
        val reordered = all.copy(panels = listOf("qr", "weather", "day"))

        assertThat(InfoLayout.visiblePanels(reordered, feed()))
            .containsExactly(InfoPanel.QR, InfoPanel.WEATHER, InfoPanel.DAY).inOrder()
    }

    @Test fun `a null panel is left out entirely`() {
        val panels = InfoLayout.visiblePanels(all, feed(weather = null, air = null))

        assertThat(panels).containsExactly(InfoPanel.DAY, InfoPanel.TRANSIT_ALERTS, InfoPanel.QR).inOrder()
    }

    @Test fun `transit alerts appear only during a disruption`() {
        assertThat(InfoLayout.visiblePanels(all, feed(transit = null))).doesNotContain(InfoPanel.TRANSIT_ALERTS)
        assertThat(InfoLayout.visiblePanels(all, feed(transit = InfoFeed.TransitAlerts(emptyList()))))
            .doesNotContain(InfoPanel.TRANSIT_ALERTS)
    }

    @Test fun `no qr band when the config has no qr`() {
        assertThat(InfoLayout.visiblePanels(all.copy(qr = null), feed())).doesNotContain(InfoPanel.QR)
    }

    @Test fun `with no feed at all only the date is drawn`() {
        assertThat(InfoLayout.visiblePanels(all, feed = null)).containsExactly(InfoPanel.DAY)
    }

    @Test fun `a panel that is not configured is never drawn, feed or not`() {
        val weatherOnly = all.copy(panels = listOf("weather"))

        assertThat(InfoLayout.visiblePanels(weatherOnly, feed())).containsExactly(InfoPanel.WEATHER)
        assertThat(InfoLayout.visiblePanels(weatherOnly, feed = null)).isEmpty()
    }

    @Test fun `the date comes from the local clock when there is no feed`() {
        val tuesdayEvening = ZonedDateTime.of(2026, 10, 6, 22, 0, 0, 0, InfoLayout.BUDAPEST).toInstant().toEpochMilli()

        val local = InfoLayout.dayFor(feed = null, nowMs = tuesdayEvening)

        assertThat(local.label).isEqualTo("2026. október 6.")
        assertThat(local.weekday).isEqualTo("kedd")
        assertThat(local.nameDays).isEmpty()
    }

    @Test fun `yesterday's feed does not put yesterday's date on the screen`() {
        val wednesday = ZonedDateTime.of(2026, 10, 7, 9, 0, 0, 0, InfoLayout.BUDAPEST).toInstant().toEpochMilli()

        val shown = InfoLayout.dayFor(feed(), nowMs = wednesday)

        assertThat(shown.label).isEqualTo("2026. október 7.")
        assertThat(shown.weekday).isEqualTo("szerda")
        // Yesterday's name days would be wrong today, so they go with the stale date.
        assertThat(shown.nameDays).isEmpty()
    }

    @Test fun `today's feed is used as it is`() {
        val tuesday = ZonedDateTime.of(2026, 10, 6, 9, 0, 0, 0, InfoLayout.BUDAPEST).toInstant().toEpochMilli()

        assertThat(InfoLayout.dayFor(feed(), tuesday)).isEqualTo(day)
    }
}
