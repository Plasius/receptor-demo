package hu.receptor.player.data.network

import com.google.common.truth.Truth.assertThat
import hu.receptor.player.core.model.SlotKind
import hu.receptor.player.core.time.WallClock
import hu.receptor.player.data.network.dto.HardwareDto
import hu.receptor.player.data.network.dto.HeartbeatRequest
import hu.receptor.player.data.network.dto.RegisterRequest
import hu.receptor.player.testing.FakeClock
import hu.receptor.player.testing.FakeMediaAsset
import hu.receptor.player.testing.FakeReceptorServer
import hu.receptor.player.testing.FakeSlot
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Before
import org.junit.Test

class PlayerApiClientTest {

    private lateinit var server: FakeReceptorServer
    private lateinit var client: PlayerApiClient
    private val clock = FakeClock()

    private val secrets = object : DeviceSecretStore {
        private var secret: String? = null
        private var id: String? = null
        override fun deviceSecret() = secret
        override fun deviceId() = id
        override fun store(deviceId: String, deviceSecret: String, assetId: String) {
            id = deviceId; secret = deviceSecret
        }
        override fun clear() { secret = null; id = null }
    }

    @Before fun setUp() {
        server = FakeReceptorServer().also { it.start() }
        client = PlayerApiFactory.create(
            baseUrl = server.baseUrl(),
            client = PlayerApiFactory.okHttpClient(secrets),
            wallClock = clock,
        )
    }

    @After fun tearDown() = server.shutdown()

    private suspend fun register(): Result<*> {
        val result = client.register(
            RegisterRequest("fake-registration-token", HardwareDto(appVersion = "0.1.0"))
        )
        result.getOrNull()?.let { secrets.store(it.deviceId, it.deviceSecret, it.assetId) }
        return result
    }

    private fun heartbeatBody() = HeartbeatRequest(
        sentAt = hu.receptor.player.core.time.HourBoundaries.formatUtc(clock.nowMs()),
        appVersion = "0.1.0", playlistVersion = null, uptimeSec = 100,
        freeStorageBytes = 1_000, totalStorageBytes = 2_000, freeMemoryBytes = 500,
        screenOn = true, networkType = "wifi", lastPlaybackError = null,
        pendingPlayLogHours = 0,
    )

    // ---- registration -------------------------------------------------------------

    @Test fun `registration yields a secret that authenticates later calls`() = runTest {
        assertThat(register().isSuccess).isTrue()
        assertThat(client.playlist().isSuccess).isTrue()
    }

    @Test fun `a consumed token maps to RegistrationTokenUsed`() = runTest {
        register()
        server.registrationTokenUsed = true
        val error = client.register(
            RegisterRequest("fake-registration-token", HardwareDto())
        ).exceptionOrNull()
        assertThat(error).isEqualTo(PlayerApiError.RegistrationTokenUsed)
    }

    @Test fun `an expired token maps to RegistrationTokenExpired`() = runTest {
        server.registrationTokenExpired = true
        val error = client.register(
            RegisterRequest("fake-registration-token", HardwareDto())
        ).exceptionOrNull()
        assertThat(error).isEqualTo(PlayerApiError.RegistrationTokenExpired)
    }

    @Test fun `an unknown token maps to Unauthorized`() = runTest {
        val error = client.register(RegisterRequest("wrong", HardwareDto())).exceptionOrNull()
        assertThat(error).isEqualTo(PlayerApiError.Unauthorized)
    }

    // ---- auth failures --------------------------------------------------------------

    @Test fun `a revoked secret maps to Unauthorized, not a generic failure`() = runTest {
        register()
        server.deviceRevoked = true
        assertThat(client.playlist().exceptionOrNull()).isEqualTo(PlayerApiError.Unauthorized)
    }

    @Test fun `a deactivated device maps to DeviceInactive, distinctly from 401`() = runTest {
        // The distinction matters: 401 means re-register, 403 means keep playing.
        register()
        server.deviceActive = false
        assertThat(client.playlist().exceptionOrNull()).isEqualTo(PlayerApiError.DeviceInactive)
    }

    // ---- playlist parsing -----------------------------------------------------------

    @Test fun `parses a playlist with every slot shape the server can emit`() = runTest {
        register()
        val booked = FakeMediaAsset.small("booked")
        server.fallbackMedia = FakeMediaAsset.small("house")
        server.slots = listOf(
            FakeSlot.direct(0, booked),
            FakeSlot.directWithoutCreative(1),
            FakeSlot.empty(2),
            FakeSlot.programmatic(3),
        )

        val playlist = client.playlist().getOrThrow()

        assertThat(playlist.slots).hasSize(4)
        // Bare hex survives the round trip into a ContentHash.
        assertThat(playlist.slots[0].media!!.contentHash.hex).isEqualTo(booked.contentHash)
        // A direct slot with no creative, carrying a house creative instead.
        assertThat(SlotKind.fromWire(playlist.slots[1].kind)).isEqualTo(SlotKind.DIRECT)
        assertThat(playlist.slots[1].media).isNull()
        assertThat(playlist.slots[1].fallbackMedia).isNotNull()
        // fallbackMedia is null where the slot has its own creative.
        assertThat(playlist.slots[0].fallbackMedia).isNull()
        assertThat(playlist.playlistVersion).startsWith("sha256:")
    }

    @Test fun `a fractional playsPerHourPerSlot does not break parsing`() = runTest {
        register()
        server.slots = (0..6).map { FakeSlot.empty(it) }
        assertThat(client.playlist().getOrThrow().loop.playsPerHourPerSlot)
            .isWithin(1e-9).of(3600.0 / 70.0)
    }

    // ---- heartbeat ------------------------------------------------------------------

    @Test fun `heartbeat reports the clock offset with the server's sign convention`() = runTest {
        register()
        // Server 30s ahead of the device: the device is BEHIND, offset is positive.
        server.serverTimeMs = clock.nowMs() + 30_000
        val response = client.heartbeat(heartbeatBody()).getOrThrow()
        assertThat(response.clockOffsetSec).isEqualTo(30.0)
        assertThat(response.clockDriftWarning).isFalse()
    }

    @Test fun `heartbeat flags drift beyond the server's own threshold`() = runTest {
        register()
        server.serverTimeMs = clock.nowMs() + 120_000
        assertThat(client.heartbeat(heartbeatBody()).getOrThrow().clockDriftWarning).isTrue()
    }

    @Test fun `heartbeat sentAt is always UTC with a literal Z`() = runTest {
        // A `+02:00` offset would 422 the batch on the playlog endpoint; the heartbeat is
        // more forgiving, but the format is shared and pinned in one place.
        register()
        client.heartbeat(heartbeatBody())
        assertThat(server.receivedHeartbeats.last()).containsMatch(
            "\"sentAt\":\"\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z\""
        )
    }

    @Test fun `a healthy heartbeat omits lastPlaybackError, clearing it server-side`() = runTest {
        register()
        client.heartbeat(heartbeatBody().copy(lastPlaybackError = "decoder died"))
        assertThat(server.storedPlaybackError).isEqualTo("decoder died")

        client.heartbeat(heartbeatBody())
        assertThat(server.storedPlaybackError).isNull()
    }

    // ---- transport and clock --------------------------------------------------------

    @Test fun `a dead-RTC clock short-circuits before any HTTPS is attempted`() = runTest {
        // Otherwise this presents as a pile of auth and network errors, which is what
        // sends whoever is debugging it in the wrong direction.
        register()
        server.resetCounters()
        clock.setWallClock(0L)

        assertThat(client.playlist().exceptionOrNull())
            .isEqualTo(PlayerApiError.ClockNotPlausible)
        assertThat(server.playlistRequests.get()).isEqualTo(0)
    }

    @Test fun `an unreachable server maps to Transport, not to an auth error`() = runTest {
        register()
        server.shutdown()
        assertThat(client.playlist().exceptionOrNull()).isInstanceOf(PlayerApiError.Transport::class.java)
    }

    @Test fun `a 5xx maps to Server with the code preserved`() = runTest {
        register()
        server.forcedPlaylistStatus = 500
        val error = client.playlist().exceptionOrNull()
        assertThat(error).isInstanceOf(PlayerApiError.Server::class.java)
        assertThat((error as PlayerApiError.Server).code).isEqualTo(500)
    }

    @Test fun `health needs no credential`() = runTest {
        assertThat(client.health().isSuccess).isTrue()
    }
}
