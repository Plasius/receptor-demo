package hu.receptor.player.data.network

import com.google.common.truth.Truth.assertThat
import hu.receptor.player.data.network.dto.PlaylistResponse
import org.junit.Test

/**
 * Pre-loaded future loops (player-api 2026-10-27): what a unit plays at any instant, and what
 * it downloads in advance — the basis for an offline unit starting November on time.
 */
class LoopScheduleTest {

    private val json = PlayerJson.create()

    private fun media(id: String, d: Char) = """{"id":"$id","url":"u/$id","contentHash":"sha256:${d.toString().repeat(64)}",
        "mimeType":"video/mp4","sizeBytes":1,"mediaType":"video","durationSec":10,"widthPx":1080,"heightPx":1920}"""

    private fun slots(vararg ids: Pair<String, Char>) = ids.mapIndexed { i, (id, d) ->
        """{"slotIndex":$i,"startOffsetSec":${i * 10},"durationSec":10,"kind":"direct","campaignId":"c-$id","media":${media(id, d)}}"""
    }.joinToString(",", "[", "]")

    private fun loopJson(n: Int) = """{"slotCount":$n,"slotDurationSec":10,"loopDurationSec":${n * 10},"playsPerHourPerSlot":0}"""

    private val raw = """
        {"playlistVersion":"sha256:now","generatedAt":"x","serverTime":"x","nextPollSeconds":300,
         "loop":${loopJson(1)},"slots":${slots("october" to '1')},
         "upcoming":[
           {"effectiveFrom":"2026-11-15T23:00:00.000Z","playlistVersion":"sha256:mid","loop":${loopJson(1)},"slots":${slots("mid-nov" to '3')}},
           {"effectiveFrom":"2026-10-31T23:00:00.000Z","playlistVersion":"sha256:nov","loop":${loopJson(2)},"slots":${slots("nov-a" to '2', "october" to '1')}},
           {"effectiveFrom":"not a date","playlistVersion":"sha256:bad","loop":${loopJson(1)},"slots":${slots("bad" to '4')}}
         ]}
    """.trimIndent()

    private val schedule = LoopBuilder.buildSchedule(json.decodeFromString(PlaylistResponse.serializer(), raw))
    private fun at(iso: String) = java.time.Instant.parse(iso).toEpochMilli()

    @Test fun `future loops are sorted and an unreadable start time is dropped, not guessed`() {
        assertThat(schedule.upcoming.map { it.loop.playlistVersion.raw })
            .containsExactly("sha256:nov", "sha256:mid").inOrder()
    }

    @Test fun `each instant plays the loop the schedule says`() {
        assertThat(schedule.activeAt(at("2026-10-31T22:59:59Z")).playlistVersion.raw).isEqualTo("sha256:now")
        assertThat(schedule.activeAt(at("2026-10-31T23:00:00Z")).playlistVersion.raw).isEqualTo("sha256:nov")
        assertThat(schedule.activeAt(at("2026-11-10T12:00:00Z")).playlistVersion.raw).isEqualTo("sha256:nov")
        assertThat(schedule.activeAt(at("2026-11-20T00:00:00Z")).playlistVersion.raw).isEqualTo("sha256:mid")
    }

    @Test fun `everything is downloaded in advance, and only the new creatives count as upcoming`() {
        assertThat(schedule.requiredMedia().map { it.assetId }).containsExactly("october", "nov-a", "mid-nov")
        assertThat(schedule.upcomingOnlyMedia().map { it.assetId }).containsExactly("nov-a", "mid-nov")
    }

    @Test fun `the stored playlist rebuilds the same schedule after a restart`() {
        val response = json.decodeFromString(PlaylistResponse.serializer(), raw)
        val stored = json.encodeToString(PlaylistResponse.serializer(), response)
        val restored = LoopBuilder.buildSchedule(json.decodeFromString(PlaylistResponse.serializer(), stored))
        assertThat(restored).isEqualTo(schedule)
    }

    @Test fun `a playlist without upcoming behaves exactly as before`() {
        val plain = LoopBuilder.buildSchedule(json.decodeFromString(PlaylistResponse.serializer(),
            raw.substringBefore(",\n \"upcoming\"").let { if (it == raw) raw else "$it}" }))
        assertThat(plain.activeAt(at("2027-01-01T00:00:00Z"))).isEqualTo(plain.current)
    }
}
