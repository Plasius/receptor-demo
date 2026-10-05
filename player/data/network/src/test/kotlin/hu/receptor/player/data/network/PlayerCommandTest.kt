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
              {"type":"reboot","requestId":"x"},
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
}
