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
import hu.receptor.player.testing.FakeClock
import hu.receptor.player.testing.FakeScheduler
import org.junit.Test
import java.io.File

/**
 * Drives the engine on a virtual clock, so a day of playout runs in milliseconds.
 *
 * Everything asserted here is a decision the engine makes — what goes on screen, when it
 * changes, what gets reported — with the decoder abstracted away. What cannot be checked
 * this way is whether the transition *looks* clean on a 55-inch panel; that needs the real
 * hardware and a high-speed camera, and is written up as an acceptance procedure instead.
 */
class PlayoutEngineTest {

    private val clock = FakeClock()
    private val scheduler = FakeScheduler(clock)
    private val surface = FakePlayoutSurface()

    private val reports = mutableListOf<SlotReport>()
    private val anomalies = mutableListOf<PlayoutAnomaly>()

    private val presentFile = File("/dev/null")
    private var missingAssets = setOf<String>()

    private fun engine() = PlayoutEngine(
        surface = surface,
        scheduler = scheduler,
        mono = clock,
        wallClock = clock,
        fileFor = { ref -> if (ref.assetId in missingAssets) null else presentFile },
        onSlotComplete = { reports += it },
        onAnomaly = { anomalies += it },
        onPersistentStall = { persistentStalls++ },
    )

    private var persistentStalls = 0

    private fun hash(seed: Int) = ContentHash.parse("%064x".format(seed))

    private fun ref(
        id: String,
        type: MediaType = MediaType.VIDEO,
        durationSec: Int = 10,
    ) = MediaRef(
        assetId = id, contentHash = hash(id.hashCode()), mediaType = type,
        mimeType = if (type == MediaType.VIDEO) "video/mp4" else "image/png",
        sizeBytes = 1_000, declaredDurationSec = durationSec,
        widthPx = 2160, heightPx = 3840,
    )

    private fun slot(
        index: Int,
        kind: SlotKind = SlotKind.DIRECT,
        media: MediaRef? = ref("asset-$index"),
        fallback: MediaRef? = null,
        durationSec: Int = 10,
    ) = LoopSlot(
        slotIndex = index, startOffsetSec = index * 10, durationSec = durationSec,
        kind = kind, bookingId = "booking-$index", campaignId = null,
        media = media, fallbackMedia = fallback,
    )

    private fun loop(vararg slots: LoopSlot, fingerprint: String = "fp-1") = Loop(
        fingerprint = LoopFingerprint(fingerprint),
        playlistVersion = PlaylistVersion("sha256:v"),
        slotCount = slots.size,
        slotDurationSec = 10,
        loopDurationSec = slots.sumOf { it.durationSec },
        slots = slots.toList(),
    )

    // ---- timing -------------------------------------------------------------------

    @Test fun `slots advance on the scheduler, never on media duration`() {
        engine().setLoop(loop(slot(0), slot(1), slot(2)))

        scheduler.advance(30_000)   // one full cycle

        assertThat(surface.shownSlotIndices()).containsExactly(0, 1, 2, 0).inOrder()
    }

    @Test fun `a creative shorter than its slot does not advance early`() {
        // The player holds its last frame; only the deadline moves the loop on. Correct
        // signage behaviour, and it is what keeps play counts matched to elapsed time.
        engine().setLoop(loop(slot(0, media = ref("short", durationSec = 3)), slot(1)))

        scheduler.advance(9_000)
        assertThat(surface.shownSlotIndices()).containsExactly(0)

        scheduler.advance(1_500)
        assertThat(surface.shownSlotIndices()).containsExactly(0, 1).inOrder()
    }

    @Test fun `a creative longer than its slot is hard cut and still counted as a play`() {
        engine().setLoop(loop(slot(0, media = ref("long", durationSec = 15)), slot(1)))

        scheduler.advance(10_000)

        assertThat(surface.shownSlotIndices()).containsExactly(0, 1).inOrder()
        val report = reports.single()
        assertThat(report.hardCut).isTrue()
        assertThat(report.playedMs).isEqualTo(10_000)
        // A hard cut is not a playback failure: the slot delivered its ten seconds.
        assertThat(report.errorCount).isEqualTo(0)
        assertThat(anomalies.map { it.type }).contains(PlayoutAnomaly.Type.HARD_CUT)
    }

    @Test fun `there is no cumulative drift over a simulated day`() {
        engine().setLoop(loop(slot(0), slot(1), slot(2), slot(3), slot(4), slot(5)))

        val oneDayMs = 24L * 60 * 60 * 1000
        scheduler.advance(oneDayMs)

        // 1440 cycles of six slots, plus the slot showing at the origin.
        assertThat(reports).hasSize(1440 * 6)
        // Every slot was on screen for exactly its ten seconds — no accumulation.
        assertThat(reports.all { it.playedMs == 10_000L }).isTrue()
        assertThat(anomalies.none { it.type == PlayoutAnomaly.Type.TIMELINE_JUMP }).isTrue()
    }

    @Test fun `a stall jumps to the slot due now and never fabricates plays`() {
        // The evidence a delivery guarantee rests on. Inventing plays that were never on
        // screen is worse than losing them.
        engine().setLoop(loop(slot(0), slot(1), slot(2)))

        // The process is frozen for 25 seconds: time passes, nothing runs. Advancing the
        // scheduler normally would not model this — it would faithfully run every boundary.
        scheduler.freeze(25_000)
        scheduler.advance(100)

        assertThat(anomalies.map { it.type }).contains(PlayoutAnomaly.Type.TIMELINE_JUMP)
        // One boundary fired, very late. A replay of the missed slots would have produced
        // three reports for slots that were never on screen.
        assertThat(reports).hasSize(1)
        // Playout resumes at the slot due NOW, not where it left off.
        assertThat(surface.shownSlotIndices().last()).isEqualTo(2)
    }

    // ---- what goes on screen -------------------------------------------------------

    @Test fun `an unsold slot with no house creative shows black`() {
        engine().setLoop(loop(slot(0), slot(1, kind = SlotKind.EMPTY, media = null)))

        scheduler.advance(10_500)

        assertThat(surface.visibleCalls().last()).isEqualTo(FakePlayoutSurface.Call.Black)
    }

    @Test fun `an unsold slot with a house creative shows it`() {
        engine().setLoop(
            loop(slot(0), slot(1, kind = SlotKind.EMPTY, media = null, fallback = ref("house")))
        )
        scheduler.advance(10_500)

        assertThat(surface.visibleCalls().last())
            .isEqualTo(FakePlayoutSurface.Call.Video(1, "house"))
    }

    @Test fun `a sold slot with no creative plays the house ad and raises an alarm`() {
        // The client is being billed for delivery they are not getting. It must be loud
        // locally; Phase 4 emits no play-log row for it.
        engine().setLoop(
            loop(slot(0, media = null, fallback = ref("house")), slot(1))
        )
        scheduler.advance(1_000)

        assertThat(anomalies.map { it.type })
            .contains(PlayoutAnomaly.Type.SOLD_SLOT_WITHOUT_CREATIVE)
    }

    @Test fun `a file missing at play time shows black rather than stalling`() {
        missingAssets = setOf("asset-1")
        engine().setLoop(loop(slot(0), slot(1)))

        scheduler.advance(10_500)

        assertThat(surface.visibleCalls().last()).isEqualTo(FakePlayoutSurface.Call.Black)
        assertThat(anomalies.map { it.type }).contains(PlayoutAnomaly.Type.MISSING_FILE)
        // The slot is reported with an error rather than silently dropped.
        scheduler.advance(10_000)
        assertThat(reports.last().errorCount).isEqualTo(1)
    }

    @Test fun `an image slot pre-rolls the next video behind it`() {
        // The trick that makes single-decoder playout look gapless: an image needs no
        // decoder, so its slot is free time to bring the next video to its first frame.
        engine().setLoop(
            loop(slot(0, media = ref("still", type = MediaType.IMAGE)), slot(1))
        )
        scheduler.advance(1_000)

        assertThat(surface.calls).contains(FakePlayoutSurface.Call.Preroll(1, "asset-1"))
    }

    @Test fun `a black slot also pre-rolls the next video`() {
        engine().setLoop(loop(slot(0, kind = SlotKind.EMPTY, media = null), slot(1)))
        scheduler.advance(1_000)

        assertThat(surface.calls).contains(FakePlayoutSurface.Call.Preroll(1, "asset-1"))
    }

    // ---- loop swaps ------------------------------------------------------------------

    @Test fun `a new loop waits for the loop boundary rather than cutting in`() {
        val engine = engine()
        engine.setLoop(loop(slot(0), slot(1), slot(2), fingerprint = "fp-old"))
        scheduler.advance(10_500)   // mid-cycle

        engine.setLoop(loop(slot(0), slot(1), fingerprint = "fp-new"))

        // Still the old loop: swapping here would leave a half-played cycle and attribute
        // slots to a booking that never finished its turn.
        scheduler.advance(5_000)
        assertThat(surface.calls.filterIsInstance<FakePlayoutSurface.Call.Prepare>()
            .map { it.fingerprint }).containsExactly("fp-old")

        scheduler.advance(20_000)
        assertThat(surface.calls.filterIsInstance<FakePlayoutSurface.Call.Prepare>()
            .map { it.fingerprint }).containsExactly("fp-old", "fp-new").inOrder()
    }

    @Test fun `re-setting the same loop does not restart it`() {
        val engine = engine()
        val same = loop(slot(0), slot(1), fingerprint = "fp-1")
        engine.setLoop(same)
        scheduler.advance(25_000)
        val prepares = surface.calls.count { it is FakePlayoutSurface.Call.Prepare }

        engine.setLoop(same)
        scheduler.advance(25_000)

        assertThat(surface.calls.count { it is FakePlayoutSurface.Call.Prepare })
            .isEqualTo(prepares)
    }

    // ---- reporting -------------------------------------------------------------------

    @Test fun `each completed slot is reported once, attributed to when it started`() {
        val startWall = clock.nowMs()
        engine().setLoop(loop(slot(0), slot(1), slot(2)))

        scheduler.advance(30_000)

        assertThat(reports).hasSize(3)
        assertThat(reports.map { it.slot.slotIndex }).containsExactly(0, 1, 2).inOrder()
        assertThat(reports[0].startedAtWallMs).isEqualTo(startWall)
        assertThat(reports[1].startedAtWallMs).isEqualTo(startWall + 10_000)
        assertThat(reports.all { it.playedMs == 10_000L }).isTrue()
    }

    @Test fun `a decoder error counts against the slot and falls back to black`() {
        val engine = engine()
        engine.setLoop(loop(slot(0), slot(1)))

        engine.onDecoderError("codec died")
        scheduler.advance(10_000)

        assertThat(anomalies.map { it.type }).contains(PlayoutAnomaly.Type.DECODER_ERROR)
        assertThat(reports.single().errorCount).isEqualTo(1)
        assertThat(surface.calls).contains(FakePlayoutSurface.Call.Black)
    }

    @Test fun `a video whose player never advanced is an error, not a play`() {
        // DEMO-07-1, 2026-10-30: an idle player showed black for a day while the play log
        // claimed full plays, because no exception fired after the first one.
        val engine = engine()
        engine.setLoop(loop(slot(0), slot(1)))
        surface.renderedMs = 0

        scheduler.advance(10_000)

        assertThat(anomalies.map { it.type }).contains(PlayoutAnomaly.Type.NOTHING_RENDERED)
        assertThat(reports.single().errorCount).isEqualTo(1)
    }

    @Test fun `a stalled slot resets the decoder, and a minute of stalls escalates once`() {
        // DEMO-02-1, 2026-10-30: video froze after the app restarted on a long-running unit.
        val engine = engine()
        engine.setLoop(loop(slot(0), slot(1)))
        surface.renderedMs = 0

        scheduler.advance(50_000)
        assertThat(surface.recoveries).isEqualTo(5)
        assertThat(persistentStalls).isEqualTo(0)

        scheduler.advance(10_000)
        assertThat(persistentStalls).isEqualTo(1)
    }

    @Test fun `a video that plays again clears the stall count`() {
        val engine = engine()
        engine.setLoop(loop(slot(0), slot(1)))
        surface.renderedMs = 0
        scheduler.advance(50_000)
        surface.renderedMs = 10_000
        scheduler.advance(10_000)
        surface.renderedMs = 0
        scheduler.advance(50_000)
        assertThat(persistentStalls).isEqualTo(0)
    }

    @Test fun `lateness is tracked for the health metric`() {
        val engine = engine()
        engine.setLoop(loop(slot(0), slot(1)))
        scheduler.advance(60_000)

        // On a virtual clock deadlines land exactly, so p99 is zero. What matters is that
        // the metric is populated at all — on a real box it is the earliest sign of trouble.
        assertThat(engine.p99LatenessMs()).isEqualTo(0)
    }

    @Test fun `a recreated engine resumes the loop's phase instead of restarting it`() {
        // Observed at boot on a real device: the Activity was recreated, a fresh engine
        // anchored at "now", and the cycle restarted from slot 0. Once is survivable;
        // repeatedly, the later slots of the loop would never play — a booking receiving
        // no delivery while the screen looks perfectly healthy.
        //
        // Now it falls out of wall-clock phase: any engine, at any moment, lands on the
        // slot the loop is actually due to be showing.
        val first = engine()
        val theLoop = loop(slot(0), slot(1), slot(2), slot(3), slot(4), slot(5))
        first.setLoop(theLoop)
        scheduler.advance(35_000)          // part-way through the cycle
        first.stop()
        assertThat(surface.shownSlotIndices().last()).isEqualTo(3)

        // The Activity comes back and builds a new engine over the same loop.
        val replacement = engine()
        replacement.setLoop(theLoop)

        // It picks up at the slot due now, not at slot 0.
        assertThat(surface.shownSlotIndices().last()).isEqualTo(3)
        scheduler.advance(5_000)
        assertThat(surface.shownSlotIndices().last()).isEqualTo(4)
    }

    @Test fun `a swap starts a new phase anchored at the boundary`() {
        val engine = engine()
        engine.setLoop(loop(slot(0), slot(1), slot(2), fingerprint = "fp-old"))
        scheduler.advance(10_500)

        engine.setLoop(loop(slot(0), slot(1), fingerprint = "fp-new"))
        scheduler.advance(25_000)

        // The new loop begins at its own slot 0, with no jump.
        val prepares = surface.calls.filterIsInstance<FakePlayoutSurface.Call.Prepare>()
        assertThat(prepares.map { it.fingerprint }).containsExactly("fp-old", "fp-new").inOrder()
        val afterSwap = surface.shownSlotIndices().dropWhile { it != 0 }
        assertThat(afterSwap).isNotEmpty()
    }

    @Test fun `a new version of the same content does not re-prepare the decoder`() {
        val engine = engine()
        engine.setLoop(loop(slot(0), slot(1), fingerprint = "fp-by-clock"))
        scheduler.advance(10_500)

        // The early poll after a switch to a pre-loaded loop: same slots, another version.
        engine.setLoop(loop(slot(0), slot(1), fingerprint = "fp-by-poll"))
        scheduler.advance(40_000)

        val prepares = surface.calls.filterIsInstance<FakePlayoutSurface.Call.Prepare>()
        assertThat(prepares.map { it.fingerprint }).containsExactly("fp-by-clock")
        assertThat(engine.currentLoop()?.fingerprint?.value).isEqualTo("fp-by-poll")
    }

    @Test fun `going back to the running content cancels a staged swap`() {
        val engine = engine()
        engine.setLoop(loop(slot(0), slot(1), fingerprint = "fp-a"))
        scheduler.advance(5_000)
        engine.setLoop(loop(slot(0), fingerprint = "fp-b"))

        engine.setLoop(loop(slot(0), slot(1), fingerprint = "fp-a2"))
        scheduler.advance(40_000)

        assertThat(surface.calls.filterIsInstance<FakePlayoutSurface.Call.Prepare>()).hasSize(1)
    }

    @Test fun `a decoder error names the creative on screen`() {
        val engine = engine()
        engine.setLoop(loop(slot(0)))

        engine.onDecoderError("FAILED_RUNTIME_CHECK")

        assertThat(anomalies.last().detail).isEqualTo("FAILED_RUNTIME_CHECK | playing asset-0")
    }

    @Test fun `stopping releases the surface and halts the loop`() {
        val engine = engine()
        engine.setLoop(loop(slot(0), slot(1)))
        scheduler.advance(10_000)
        val shown = surface.shownSlotIndices().size

        engine.stop()
        scheduler.advance(60_000)

        assertThat(surface.calls).contains(FakePlayoutSurface.Call.Release)
        assertThat(surface.shownSlotIndices()).hasSize(shown)
        assertThat(engine.isRunning).isFalse()
    }

    // ---- packed loops and nothing booked (player-api 2026-10-16) -----------------------

    /** A slot keeping its network number [slotIndex] but packed at [position] in the loop. */
    private fun packed(slotIndex: Int, position: Int) = LoopSlot(
        slotIndex = slotIndex, startOffsetSec = position * 10, durationSec = 10,
        kind = SlotKind.DIRECT, bookingId = null, campaignId = "campaign-$slotIndex",
        media = ref("asset-$slotIndex"), fallbackMedia = null,
    )

    @Test fun `a packed loop with gaps in slotIndex plays back to back and reports network numbers`() {
        engine().setLoop(loop(packed(1, 0), packed(4, 1)))

        scheduler.advance(20_000)   // one 20 s cycle

        assertThat(reports.map { it.slot.slotIndex }).containsExactly(1, 4).inOrder()
        assertThat(anomalies).isEmpty()
    }

    @Test fun `nothing booked shows black and reports nothing`() {
        engine().setLoop(loop())

        scheduler.advance(120_000)

        assertThat(surface.visibleCalls()).containsExactly(FakePlayoutSurface.Call.Black)
        assertThat(reports).isEmpty()
        assertThat(anomalies).isEmpty()
    }

    @Test fun `bookings arriving on a dark screen start at once`() {
        val engine = engine()
        engine.setLoop(loop())
        scheduler.advance(5_000)

        engine.setLoop(loop(slot(0), slot(1), fingerprint = "fp-2"))

        assertThat(surface.visibleCalls().last()).isNotEqualTo(FakePlayoutSurface.Call.Black)
        scheduler.advance(20_000)
        assertThat(reports).isNotEmpty()
    }

    @Test fun `losing every booking goes dark at the next loop boundary`() {
        val engine = engine()
        engine.setLoop(loop(slot(0), slot(1)))
        scheduler.advance(5_000)

        engine.setLoop(loop(fingerprint = "fp-empty"))
        scheduler.advance(15_000)   // finishes the 20 s cycle
        val played = reports.size

        scheduler.advance(60_000)
        assertThat(surface.visibleCalls().last()).isEqualTo(FakePlayoutSurface.Call.Black)
        assertThat(reports).hasSize(played)
    }
}
