package hu.receptor.player.feature.playout

import com.google.common.truth.Truth.assertThat
import hu.receptor.player.core.model.ContentHash
import hu.receptor.player.core.model.Loop
import hu.receptor.player.core.model.LoopFingerprint
import hu.receptor.player.core.model.LoopSlot
import hu.receptor.player.core.model.MediaRef
import hu.receptor.player.core.model.MediaType
import hu.receptor.player.core.model.PlaylistVersion
import hu.receptor.player.core.model.SlotKind
import hu.receptor.player.core.model.info.InfoConfig
import hu.receptor.player.feature.playout.info.WeatherIcon
import hu.receptor.player.testing.FakeClock
import hu.receptor.player.testing.FakeScheduler
import org.junit.Test
import java.io.File

/**
 * An info slot is an ordinary slot (spec §6a): drawn for exactly its duration, rotated,
 * play-logged with the info asset's id, and free pre-roll time for the next video. Only a
 * template this build cannot draw is different — black, plus an anomaly.
 */
class InfoPlayoutTest {

    private val clock = FakeClock()
    private val scheduler = FakeScheduler(clock)
    private val surface = FakePlayoutSurface()
    private val reports = mutableListOf<SlotReport>()
    private val anomalies = mutableListOf<PlayoutAnomaly>()

    private val goodConfig = InfoConfig("budapest-info", 1, title = "Budapest ma", panels = listOf("day"))
    private var configResult: InfoConfig.Result = InfoConfig.Result.Ok(goodConfig)

    private fun engine() = PlayoutEngine(
        surface = surface,
        scheduler = scheduler,
        mono = clock,
        wallClock = clock,
        fileFor = { File("/dev/null") },
        infoConfigFor = { configResult },
        onSlotComplete = { reports += it },
        onAnomaly = { anomalies += it },
    )

    private fun ref(id: String, type: MediaType) = MediaRef(
        assetId = id, contentHash = ContentHash.parse("%064x".format(id.hashCode())), mediaType = type,
        mimeType = if (type == MediaType.INFO) "application/vnd.receptor.info+json" else "video/mp4",
        sizeBytes = 300, declaredDurationSec = 10, widthPx = 2160, heightPx = 3840,
    )

    private val info = ref("info-1", MediaType.INFO)
    private val video = ref("video-1", MediaType.VIDEO)

    private fun slot(index: Int, media: MediaRef, rotation: List<MediaRef> = emptyList()) = LoopSlot(
        slotIndex = index, startOffsetSec = index * 10, durationSec = 10, kind = SlotKind.DIRECT,
        bookingId = "booking-$index", campaignId = null, media = media, fallbackMedia = null,
        mediaRotation = rotation,
    )

    private fun loop(vararg slots: LoopSlot) = Loop(
        fingerprint = LoopFingerprint("fp"), playlistVersion = PlaylistVersion("sha256:v"),
        slotCount = slots.size, slotDurationSec = 10, loopDurationSec = slots.sumOf { it.durationSec },
        slots = slots.toList(),
    )

    @Test fun `an info slot is drawn for exactly its duration, then the loop moves on`() {
        engine().setLoop(loop(slot(0, info), slot(1, video)))

        scheduler.advance(40_000)   // two full cycles

        assertThat(surface.shownSlotIndices()).containsExactly(0, 1, 0, 1, 0).inOrder()
        assertThat(surface.visibleCalls().first()).isEqualTo(FakePlayoutSurface.Call.Info(0, "info-1", "Budapest ma"))
    }

    @Test fun `the next video is pre-rolled behind the info screen`() {
        engine().setLoop(loop(slot(0, info), slot(1, video)))
        scheduler.advance(1_000)

        assertThat(surface.calls).contains(FakePlayoutSurface.Call.Preroll(1, "video-1"))
    }

    @Test fun `it is play-logged as a direct play of the info asset`() {
        engine().setLoop(loop(slot(0, info), slot(1, video)))

        scheduler.advance(10_500)

        val first = reports.first()
        assertThat(first.slot.kind).isEqualTo(SlotKind.DIRECT)
        assertThat(first.playedMedia?.assetId).isEqualTo("info-1")
        assertThat(first.errorCount).isEqualTo(0)
    }

    @Test fun `an unknown template shows black and raises an anomaly, without breaking timing`() {
        configResult = InfoConfig.Result.Unsupported("unknown template 'vienna-info'")
        engine().setLoop(loop(slot(0, info), slot(1, video)))

        scheduler.advance(20_000)

        assertThat(surface.visibleCalls().first()).isEqualTo(FakePlayoutSurface.Call.Black)
        assertThat(anomalies.map { it.type }).contains(PlayoutAnomaly.Type.INFO_UNSUPPORTED)
        // The loop carries on: slot 1's video still plays on time.
        assertThat(surface.calls).contains(FakePlayoutSurface.Call.Video(1, "video-1"))
    }

    @Test fun `an info screen inside a rotation takes its turn`() {
        engine().setLoop(loop(slot(0, video, rotation = listOf(video, info))))

        scheduler.advance(20_000)   // two cycles of a one-slot loop

        val shown = surface.visibleCalls().take(2)
        assertThat(shown).containsAtLeast(
            FakePlayoutSurface.Call.Video(0, "video-1"),
            FakePlayoutSurface.Call.Info(0, "info-1", "Budapest ma"),
        )
    }

    // ---- configs and icons ------------------------------------------------------------

    @Test fun `configs are parsed once and then served from memory`() {
        val dir = createTempDir()
        val file = File(dir, "cfg").apply { writeText("""{"template":"budapest-info","version":1,"title":"T","panels":["day"]}""") }
        val configs = InfoConfigs()
        var reads = 0
        val fileFor: (MediaRef) -> File? = { reads++; file }

        configs.preload(loop(slot(0, info)), fileFor)
        file.delete()   // gone from disk: the slot boundary must not need it
        val result = configs.resultFor(info, fileFor)

        assertThat(result).isInstanceOf(InfoConfig.Result.Ok::class.java)
        assertThat(reads).isEqualTo(1)
        dir.deleteRecursively()
    }

    @Test fun `every OpenWeather icon code has an icon`() {
        val codes = listOf("01", "02", "03", "04", "09", "10", "11", "13", "50").flatMap { listOf("${it}d", "${it}n") }

        val glyphs = codes.associateWith(WeatherIcon::glyphFor)

        assertThat(glyphs["01d"]).isEqualTo(WeatherIcon.Glyph.CLEAR_DAY)
        assertThat(glyphs["01n"]).isEqualTo(WeatherIcon.Glyph.CLEAR_NIGHT)
        assertThat(glyphs["11d"]).isEqualTo(WeatherIcon.Glyph.THUNDER)
        assertThat(glyphs["50n"]).isEqualTo(WeatherIcon.Glyph.MIST)
        // An unknown code still draws something rather than an empty square.
        assertThat(WeatherIcon.glyphFor("99x")).isEqualTo(WeatherIcon.Glyph.CLOUD)
    }
}
