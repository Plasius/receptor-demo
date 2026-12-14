package hu.receptor.player.data.network

import com.google.common.truth.Truth.assertThat
import hu.receptor.player.data.network.dto.PlayerCommand
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import org.junit.Test

/**
 * Commands ride on the heartbeat, which is the only channel that reports a unit alive. So the
 * question for every case here is the same: does a command this build cannot use cost us the
 * entry, or the heartbeat?
 */
class PlayerCommandTest {

    private fun parse(json: String): List<PlayerCommand> =
        PlayerCommand.parseAll(Json.decodeFromString<List<JsonElement>>(json))

    @Test fun `reads a screenshot command`() {
        val commands = parse("""[{"type":"screenshot","requestId":"b1c9","width":320,"height":180}]""")

        assertThat(commands).containsExactly(PlayerCommand.Screenshot("b1c9", 320, 180))
    }

    @Test fun `reads an upload-log command`() {
        assertThat(parse("""[{"type":"uploadLog","requestId":"a1"}]"""))
            .containsExactly(PlayerCommand.UploadLog("a1"))
    }

    @Test fun `fills in a missing size`() {
        val only = parse("""[{"type":"screenshot","requestId":"b1c9"}]""").single()

        assertThat(only).isEqualTo(
            PlayerCommand.Screenshot("b1c9", PlayerCommand.DEFAULT_WIDTH, PlayerCommand.DEFAULT_HEIGHT)
        )
    }

    @Test fun `clamps an absurd size rather than refusing the command`() {
        val only = parse("""[{"type":"screenshot","requestId":"b1c9","width":99999,"height":0}]""")
            .single() as PlayerCommand.Screenshot

        assertThat(only.width).isEqualTo(PlayerCommand.MAX_DIMENSION)
        assertThat(only.height).isEqualTo(PlayerCommand.MIN_DIMENSION)
    }

    @Test fun `drops what it cannot act on, and keeps the rest`() {
        val commands = parse(
            """[
              {"type":"selfDestruct","requestId":"x"},
              {"type":"screenshot"},
              {"requestId":"y"},
              "screenshot",
              42,
              {"type":"screenshot","requestId":"  "},
              {"type":"screenshot","requestId":"keep-me"}
            ]"""
        )

        assertThat(commands.map { it.requestId }).containsExactly("keep-me")
    }

    @Test fun `an empty list is normal`() {
        assertThat(parse("[]")).isEmpty()
    }

    @Test fun `reads a setVolume command`() {
        val cmd = parse("""[{"type":"setVolume","requestId":"v1","percent":35}]""").single()
        assertThat(cmd).isEqualTo(PlayerCommand.SetVolume("v1", 35))
    }

    @Test fun `zero is a valid level - silent`() {
        assertThat(parse("""[{"type":"setVolume","requestId":"v2","percent":0}]""").single())
            .isEqualTo(PlayerCommand.SetVolume("v2", 0))
    }

    @Test fun `a setVolume without a valid level is dropped, never guessed`() {
        assertThat(parse("""[{"type":"setVolume","requestId":"v3"}]""")).isEmpty()
        assertThat(parse("""[{"type":"setVolume","requestId":"v4","percent":150}]""")).isEmpty()
        assertThat(parse("""[{"type":"setVolume","requestId":"v5","percent":"loud"}]""")).isEmpty()
    }

    @Test fun `screenshot and volume commands arrive together`() {
        val cmds = parse("""[{"type":"screenshot","requestId":"s1"},{"type":"setVolume","requestId":"v6","percent":10}]""")
        assertThat(cmds.map { it.requestId }).containsExactly("s1", "v6").inOrder()
    }

    @Test fun `reads a setBrightness command`() {
        assertThat(parse("""[{"type":"setBrightness","requestId":"b1","percent":40}]""").single())
            .isEqualTo(PlayerCommand.SetBrightness("b1", 40))
    }

    @Test fun `a setBrightness below the floor is raised to it, never blacks the screen out`() {
        assertThat(parse("""[{"type":"setBrightness","requestId":"b2","percent":0}]""").single())
            .isEqualTo(PlayerCommand.SetBrightness("b2", 10))
    }

    @Test fun `a setBrightness without a valid level is dropped`() {
        assertThat(parse("""[{"type":"setBrightness","requestId":"b3"}]""")).isEmpty()
        assertThat(parse("""[{"type":"setBrightness","requestId":"b4","percent":101}]""")).isEmpty()
    }

    @Test fun `reads a reboot command`() {
        assertThat(parse("""[{"type":"reboot","requestId":"r1"}]""").single())
            .isEqualTo(PlayerCommand.Reboot("r1"))
        assertThat(parse("""[{"type":"reboot"}]""")).isEmpty()
    }
}
