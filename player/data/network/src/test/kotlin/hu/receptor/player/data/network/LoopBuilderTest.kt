package hu.receptor.player.data.network

import com.google.common.truth.Truth.assertThat
import hu.receptor.player.core.model.ResolvedItem
import hu.receptor.player.core.model.SlotKind
import hu.receptor.player.core.time.WallClock
import hu.receptor.player.testing.FakeClock
import hu.receptor.player.testing.FakeMediaAsset
import hu.receptor.player.testing.FakeReceptorServer
import hu.receptor.player.testing.FakeSlot
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * Builds loops from responses the fake server actually produces, rather than from
 * hand-written DTOs — so the mapping is exercised against the server's real shapes,
 * including the ones the spec document does not describe.
 */
class LoopBuilderTest {

    private lateinit var server: FakeReceptorServer
    private lateinit var client: PlayerApiClient
    private val clock: WallClock = FakeClock()

    private val secrets = object : DeviceSecretStore {
        override fun deviceSecret() = "secret"
        override fun deviceId() = "dev-1"
        override fun store(deviceId: String, deviceSecret: String, assetId: String) = Unit
        override fun clear() = Unit
    }

    @Before fun setUp() {
        server = FakeReceptorServer().also { it.deviceSecret = "secret"; it.start() }
        client = PlayerApiFactory.create(
            server.baseUrl(), PlayerApiFactory.okHttpClient(secrets), clock,
        )
    }

    @After fun tearDown() = server.shutdown()

    private suspend fun loop() = LoopBuilder.build(client.playlist().getOrThrow())

    @Test fun `resolves every slot shape the server can emit`() = runTest {
        val booked = FakeMediaAsset.small("booked")
        server.fallbackMedia = FakeMediaAsset.small("house")
        server.slots = listOf(
            FakeSlot.direct(0, booked),
            FakeSlot.directWithoutCreative(1),
            FakeSlot.empty(2),
            FakeSlot.programmatic(3),
        )

        val loop = loop()

        assertThat(loop.slots.map { it.kind }).containsExactly(
            SlotKind.DIRECT, SlotKind.DIRECT, SlotKind.EMPTY, SlotKind.PROGRAMMATIC,
        ).inOrder()
        // A booked slot plays its own creative and is the only reportable one.
        assertThat(loop.slots[0].item)
            .isEqualTo(ResolvedItem.Media(loop.slots[0].media!!))
        assertThat(loop.slots[0].isReportable).isTrue()
        // A sold slot with no creative falls back, and reports nothing — the booking
        // genuinely delivered nothing.
        assertThat(loop.slots[1].media).isNull()
        assertThat(loop.slots[1].item).isInstanceOf(ResolvedItem.Media::class.java)
        assertThat(loop.slots[1].isReportable).isFalse()
        assertThat(loop.slots.drop(1).none { it.isReportable }).isTrue()
    }

    @Test fun `a slot with neither creative resolves to black`() = runTest {
        server.fallbackMedia = null
        server.slots = listOf(FakeSlot.empty(0))
        assertThat(loop().slots[0].item).isEqualTo(ResolvedItem.Black)
    }

    @Test fun `requiredMedia counts the house creative once, not once per slot`() = runTest {
        server.fallbackMedia = FakeMediaAsset.small("house")
        server.slots = listOf(FakeSlot.empty(0), FakeSlot.empty(1), FakeSlot.empty(2))

        assertThat(loop().requiredMedia()).hasSize(1)
    }

    @Test fun `the fingerprint changes when only the house creative changes`() = runTest {
        // The gap that the server's playlistVersion leaves open, closed locally.
        server.slots = listOf(FakeSlot.direct(0, FakeMediaAsset.small("a")), FakeSlot.empty(1))
        server.fallbackMedia = FakeMediaAsset.small("house-1")
        val before = loop()

        server.fallbackMedia = FakeMediaAsset.small("house-2")
        val after = loop()

        assertThat(after.playlistVersion).isEqualTo(before.playlistVersion)
        assertThat(after.fingerprint).isNotEqualTo(before.fingerprint)
    }

    @Test fun `a well-formed loop reports no geometry anomaly`() = runTest {
        server.slots = (0..5).map { FakeSlot.empty(it) }
        assertThat(LoopBuilder.geometryAnomaly(loop())).isNull()
    }

    @Test fun `offsets come from the server, not from index times duration`() = runTest {
        server.slots = listOf(
            FakeSlot.empty(0).copy(durationSec = 15),
            FakeSlot.empty(1).copy(durationSec = 5),
            FakeSlot.empty(2).copy(durationSec = 10),
        )
        val loop = loop()

        assertThat(loop.slots.map { it.startOffsetSec }).containsExactly(0, 15, 20).inOrder()
        assertThat(LoopBuilder.geometryAnomaly(loop)).isNull()
    }
}
