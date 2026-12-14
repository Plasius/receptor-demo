package hu.receptor.player.core.model.info

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class InfoConfigTest {

    private fun parse(json: String) = InfoConfig.parse(json.toByteArray())

    private val spec = """
        {"template":"budapest-info","version":1,"title":"Budapest ma",
         "panels":["day","weather","airQuality","transitAlerts","qr"],
         "qr":{"url":"https://example.com","label":"Hirdessen nálunk"}}
    """

    @Test fun `parses the example from the spec`() {
        val config = (parse(spec) as InfoConfig.Result.Ok).config

        assertThat(config.title).isEqualTo("Budapest ma")
        assertThat(config.knownPanels).containsExactly(
            InfoPanel.DAY, InfoPanel.WEATHER, InfoPanel.AIR_QUALITY, InfoPanel.TRANSIT_ALERTS, InfoPanel.QR,
        ).inOrder()
        assertThat(config.qr?.url).isEqualTo("https://example.com")
    }

    @Test fun `qr may be null`() {
        val config = (parse("""{"template":"budapest-info","version":1,"title":"T","panels":["day"],"qr":null}""")
            as InfoConfig.Result.Ok).config

        assertThat(config.qr).isNull()
    }

    @Test fun `an unknown template is unsupported, not a crash`() {
        val result = parse("""{"template":"vienna-info","version":1,"title":"T","panels":["day"]}""")

        assertThat(result).isInstanceOf(InfoConfig.Result.Unsupported::class.java)
        assertThat((result as InfoConfig.Result.Unsupported).reason).contains("vienna-info")
    }

    @Test fun `a newer version of a known template is unsupported`() {
        val result = parse("""{"template":"budapest-info","version":2,"title":"T","panels":["day"]}""")

        assertThat(result).isInstanceOf(InfoConfig.Result.Unsupported::class.java)
    }

    @Test fun `something that is not a config is invalid, not a crash`() {
        assertThat(parse("not json")).isInstanceOf(InfoConfig.Result.Invalid::class.java)
        assertThat(parse("""{"title":"no template"}""")).isInstanceOf(InfoConfig.Result.Invalid::class.java)
        assertThat(InfoConfig.parse(ByteArray(0))).isInstanceOf(InfoConfig.Result.Invalid::class.java)
    }

    @Test fun `an unknown panel is skipped, the rest kept in order`() {
        val config = (parse("""{"template":"budapest-info","version":1,"title":"T","panels":["weather","pollen","day"]}""")
            as InfoConfig.Result.Ok).config

        assertThat(config.knownPanels).containsExactly(InfoPanel.WEATHER, InfoPanel.DAY).inOrder()
    }
}
