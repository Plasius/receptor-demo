package hu.receptor.player.data.network

import com.google.common.truth.Truth.assertThat
import hu.receptor.player.data.network.dto.PlaylistResponse
import org.junit.Test

/**
 * A restarted unit rebuilds its loop from the playlist JSON it stored (see PlayerService).
 * Whatever the server sent must survive that trip — above all the rotation lists, whose loss
 * made a restarted screen show only each slot's first creative and credit every play to it.
 */
class PlaylistRestoreTest {

    private val json = PlayerJson.create()

    private fun media(id: String, hashDigit: Char) = """
        {"id":"$id","url":"https://r/api/player/media/$id","contentHash":"sha256:${hashDigit.toString().repeat(64)}",
         "mimeType":"video/mp4","sizeBytes":1000,"mediaType":"video","durationSec":10,"widthPx":1080,"heightPx":1920}
    """.trimIndent()

    private val received = """
        {"playlistVersion":"sha256:v1","generatedAt":"2026-10-22T12:00:00.000Z","serverTime":"2026-10-22T12:00:00.000Z",
         "nextPollSeconds":300,
         "loop":{"slotCount":2,"slotDurationSec":10,"loopDurationSec":20,"playsPerHourPerSlot":180},
         "slots":[
           {"slotIndex":2,"startOffsetSec":0,"durationSec":10,"kind":"direct","campaignId":"camp-a",
            "media":${media("a1", '1')},
            "mediaRotation":[${media("a1", '1')},${media("a2", '2')},${media("a3", '3')}],"mediaRotationLoops":1},
           {"slotIndex":4,"startOffsetSec":10,"durationSec":10,"kind":"direct","campaignId":"camp-b",
            "media":${media("b1", '4')}}
         ]}
    """.trimIndent()

    private fun restored(response: PlaylistResponse) = LoopBuilder.build(
        json.decodeFromString(PlaylistResponse.serializer(), json.encodeToString(PlaylistResponse.serializer(), response))
    )

    @Test fun `a loop rebuilt from the stored playlist is identical, rotation included`() {
        val response = json.decodeFromString(PlaylistResponse.serializer(), received)
        val fresh = LoopBuilder.build(response)

        val afterRestart = restored(response)

        assertThat(afterRestart).isEqualTo(fresh)
        assertThat(afterRestart.slots[0].mediaRotation.map { it.assetId }).containsExactly("a1", "a2", "a3").inOrder()
    }

    @Test fun `after a restart each cycle still credits the creative actually on screen`() {
        val afterRestart = restored(json.decodeFromString(PlaylistResponse.serializer(), received))
        val slot = afterRestart.slots[0]
        val loopSec = afterRestart.loopDurationSec

        // Three consecutive 20 s cycles show — and the play log records — three creatives.
        val shown = (0 until 3).map { cycle -> slot.mediaAt(cycle * loopSec * 1000L, loopSec)?.assetId }
        assertThat(shown).containsExactly("a1", "a2", "a3").inOrder()
        assertThat(slot.campaignId).isEqualTo("camp-a")
        assertThat(afterRestart.slots.map { it.slotIndex }).containsExactly(2, 4).inOrder()
    }
}
