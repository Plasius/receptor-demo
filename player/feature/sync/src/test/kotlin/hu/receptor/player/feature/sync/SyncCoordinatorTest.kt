package hu.receptor.player.feature.sync

import com.google.common.truth.Truth.assertThat
import hu.receptor.player.core.time.ClockOffsetTracker
import hu.receptor.player.data.network.DeviceSecretStore
import hu.receptor.player.data.network.PlayerApiClient
import hu.receptor.player.data.network.PlayerApiFactory
import hu.receptor.player.testing.FakeClock
import hu.receptor.player.testing.FakeReceptorServer
import hu.receptor.player.testing.TestSleeper
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * Drives the coordinator against the fake server over real HTTP, with waiting injected so
 * the loop runs a bounded number of iterations at full speed. Every assertion is either on
 * what reached the server or on the interval the coordinator asked to wait — both
 * deterministic, neither dependent on wall-clock timing.
 */
class SyncCoordinatorTest {

    private lateinit var server: FakeReceptorServer
    private var api: PlayerApiClient? = null
    /** Mirrors production: resolved per pass, so it can appear after the loop has started. */
    private val apiSource = ApiSource { api }
    private val clock = FakeClock()
    private val offsets = ClockOffsetTracker()

    private val secrets = object : DeviceSecretStore {
        var secret: String? = null
        var id: String? = null
        override fun deviceSecret() = secret
        override fun deviceId() = id
        override fun store(deviceId: String, deviceSecret: String, assetId: String) {
            id = deviceId; secret = deviceSecret
        }
        override fun clear() { secret = null; id = null }
    }

    private val tokens = object : RegistrationManager.RegistrationTokenSource {
        var token: String? = "fake-registration-token"
        override fun registrationToken() = token
        override fun clearRegistrationToken() { token = null }
    }

    private val telemetry = object : DeviceTelemetryProvider {
        override fun uptimeSec() = 3600L
        override fun freeStorageBytes() = 20_000_000_000L
        override fun totalStorageBytes() = 32_000_000_000L
        override fun freeMemoryBytes() = 1_500_000_000L
        override fun screenOn() = true
        override fun networkType() = "wifi"
        override fun appVersion() = "0.1.0"
    }

    private val status = object : PlayerStatusSource {
        var playbackError: String? = null
        override fun activePlaylistVersion(): String? = null
        override fun lastPlaybackError() = playbackError
        override fun pendingPlayLogHours() = 0
    }

    /** Polls a condition against the real clock, since virtual time is not advancing here. */
    private suspend fun awaitReal(what: String, timeoutMs: Long = 5_000, condition: () -> Boolean) {
        val deadline = System.nanoTime() + timeoutMs * 1_000_000
        while (!condition() && System.nanoTime() < deadline) kotlinx.coroutines.yield()
        if (!condition()) throw AssertionError("Timed out waiting for: $what")
    }

    @Before fun setUp() {
        server = FakeReceptorServer().also { it.start() }
        api = PlayerApiFactory.create(
            server.baseUrl(), PlayerApiFactory.okHttpClient(secrets), clock,
        )
    }

    @After fun tearDown() = server.shutdown()

    /**
     * Runs the coordinator until it has requested [iterations] waits, then cancels it.
     * Bounded by a real timeout so a hang fails the test rather than the build.
     */
    private suspend fun CoroutineScope.runLoop(iterations: Int = 3): TestSleeper {
        val sleeper = TestSleeper(maxSleeps = iterations)
        val coordinator = SyncCoordinator(
            apiSource = apiSource, secrets = secrets,
            registration = RegistrationManager(
                apiSource, secrets, tokens, telemetry,
                RegistrationManager.HardwareInfo("11", "VisionFlow", "55DM66D", 2160, 3840),
            ),
            telemetry = telemetry, status = status,
            offsetTracker = offsets, wallClock = clock, sleeper = sleeper,
        )
        val job = Job()
        val scope = CoroutineScope(coroutineContext + job)
        coordinator.start(scope)
        withTimeoutOrNull(5_000) {
            while (sleeper.requested.size < iterations) kotlinx.coroutines.yield()
        }
        job.cancel()
        return sleeper
    }

    @Test fun `a unit provisioned after startup picks it up without a restart`() = runTest {
        // The service is woken by the device-admin broadcast before the provisioning
        // broadcast lands. A client captured at construction time would be null forever,
        // and only a reboot would revive the unit.
        val pending = api
        api = null

        // Provisioning is flipped on at a known point in the loop rather than after a
        // real-time wait, so the test cannot race the loop in either direction.
        var pollsWhileUnprovisioned = 0
        val sleeper = TestSleeper(maxSleeps = 6) { index, _ ->
            if (index <= 2) pollsWhileUnprovisioned++
            if (index == 2) api = pending
        }
        val coordinator = SyncCoordinator(
            apiSource = apiSource, secrets = secrets,
            registration = RegistrationManager(
                apiSource, secrets, tokens, telemetry,
                RegistrationManager.HardwareInfo("11", "VisionFlow", "55DM66D", 2160, 3840),
            ),
            telemetry = telemetry, status = status,
            offsetTracker = offsets, wallClock = clock, sleeper = sleeper,
        )
        val job = kotlinx.coroutines.Job()
        val scope = CoroutineScope(coroutineContext + job)
        coordinator.start(scope)

        // Await the secret, not the request counter: the counter increments when the
        // request arrives, which is before the client has the response to store.
        awaitReal("secret stored") { secrets.secret != null }
        job.cancel()

        // It polled for a server URL rather than backing off into silence...
        assertThat(pollsWhileUnprovisioned).isEqualTo(2)
        assertThat(sleeper.requested.take(2)).containsExactly(10_000L, 10_000L)
        // ...and picked provisioning up mid-loop, with no restart.
        assertThat(secrets.secret).isNotNull()
    }

    @Test fun `registers on the first pass, then heartbeats`() = runTest {
        runLoop()

        assertThat(secrets.secret).isNotNull()
        assertThat(server.registerRequests.get()).isEqualTo(1)
        assertThat(server.heartbeatRequests.get()).isAtLeast(1)
        // A single-use token must not linger once redeemed.
        assertThat(tokens.token).isNull()
    }

    @Test fun `waits exactly as long as the server asks, not a hardcoded 60 seconds`() = runTest {
        server.nextHeartbeatSeconds = 300

        val sleeper = runLoop(iterations = 2)

        // The requirement stated directly: the cadence came from nextHeartbeatSeconds.
        assertThat(sleeper.requested).containsExactly(300_000L, 300_000L)
    }

    @Test fun `an absurd server interval is clamped rather than obeyed`() = runTest {
        // The server dictates cadence, but a bad value must not be able to hammer 25 boxes
        // through one access point.
        server.nextHeartbeatSeconds = 0
        assertThat(runLoop(iterations = 2).requested).containsExactly(10_000L, 10_000L)

        server.nextHeartbeatSeconds = 999_999
        assertThat(runLoop(iterations = 1).requested).containsExactly(3_600_000L)
    }

    @Test fun `records the clock offset for later hour attribution`() = runTest {
        server.serverTimeMs = clock.nowMs() + 45_000
        runLoop()
        assertThat(offsets.offsetMs()).isEqualTo(45_000L)
    }

    @Test fun `the heartbeat reports the raw device clock, not the corrected one`() = runTest {
        // Correcting sentAt here would make the server compute an offset of zero and hide
        // exactly the drift the evidence chain depends on seeing.
        server.serverTimeMs = clock.nowMs() + 45_000
        runLoop()

        val sent = Regex("\"sentAt\":\"([^\"]+)\"")
            .find(server.receivedHeartbeats.first())!!.groupValues[1]
        assertThat(java.time.Instant.parse(sent).toEpochMilli()).isEqualTo(clock.nowMs())
    }

    @Test fun `a device deactivated after registering keeps heartbeating, slowly`() = runTest {
        // 403 must never stop playout, and the box must stay visibly alive to the operator
        // who deactivated it.
        runLoop(iterations = 1)
        server.deviceActive = false
        server.resetCounters()

        val sleeper = runLoop(iterations = 2)

        assertThat(server.heartbeatRequests.get()).isAtLeast(2)
        assertThat(sleeper.requested).containsExactly(300_000L, 300_000L)
    }

    @Test fun `a device deactivated before registering backs off instead of spinning`() = runTest {
        // A different situation from the above: registration itself returns 403, so there
        // is no credential and nothing to heartbeat with. Retrying is right — an operator
        // may reactivate the device — but only on a backoff.
        server.deviceActive = false

        val sleeper = runLoop(iterations = 3)

        assertThat(secrets.secret).isNull()
        assertThat(server.heartbeatRequests.get()).isEqualTo(0)
        assertThat(sleeper.requested.first()).isAtLeast(2_500L)
        assertThat(sleeper.requested.last()).isGreaterThan(sleeper.requested.first())
    }

    @Test fun `a stale 401 does not wipe a credential obtained concurrently`() = runTest {
        // Observed on a real device: the heartbeat loop registered and stored a secret
        // while the playlist loop was already in flight with none. The playlist loop's 401
        // then cleared the fresh secret, and the two loops destroyed each other's work in a
        // registration loop that never settled.
        //
        // A rejection only says something about the credential it was issued against.
        runLoop(iterations = 1)
        val good = secrets.secret
        assertThat(good).isNotNull()

        val registration = RegistrationManager(
            apiSource, secrets, tokens, telemetry,
            RegistrationManager.HardwareInfo("11", "VisionFlow", "55DM66D", 2160, 3840),
        )
        // A 401 earned by a credential we no longer hold — or never held.
        registration.onCredentialRejected(presentedSecret = null)
        assertThat(secrets.secret).isEqualTo(good)

        registration.onCredentialRejected(presentedSecret = "some-older-secret")
        assertThat(secrets.secret).isEqualTo(good)

        // But a 401 against the credential actually in use must still clear it.
        registration.onCredentialRejected(presentedSecret = good)
        assertThat(secrets.secret).isNull()
    }

    @Test fun `a revoked credential is cleared so the unit can be re-provisioned`() = runTest {
        runLoop(iterations = 1)
        assertThat(secrets.secret).isNotNull()

        server.deviceRevoked = true
        runLoop(iterations = 2)

        assertThat(secrets.secret).isNull()
    }

    @Test fun `a dead token is not retried in a tight loop`() = runTest {
        // Nothing the device does revives a consumed token; only an operator issuing a new
        // one in /lejatszok can. A fast retry would just burn the fleet's uplink.
        tokens.token = "already-used"
        server.registrationToken = "already-used"
        server.registrationTokenUsed = true

        val sleeper = runLoop(iterations = 2)

        assertThat(server.registerRequests.get()).isAtMost(2)
        assertThat(sleeper.requested).containsExactly(900_000L, 900_000L)
    }

    @Test fun `an unprovisioned unit never contacts the server`() = runTest {
        tokens.token = null
        runLoop(iterations = 2)

        assertThat(server.registerRequests.get()).isEqualTo(0)
        assertThat(server.heartbeatRequests.get()).isEqualTo(0)
    }

    @Test fun `server errors back off exponentially with jitter`() = runTest {
        server.forcedHeartbeatStatus = 500
        val waits = runLoop(iterations = 4).requested

        // Full jitter means the values are not fixed, but each is drawn from a window that
        // doubles — so the last wait must exceed the first by a wide margin, and none may
        // collapse to a tight retry.
        assertThat(waits.first()).isAtLeast(2_500L)
        assertThat(waits.last()).isGreaterThan(waits.first())
    }

    @Test fun `a long outage never stretches heartbeat retries past two minutes`() = runTest {
        server.forcedHeartbeatStatus = 500
        val waits = runLoop(iterations = 12).requested

        assertThat(waits).hasSize(12)
        assertThat(waits.max()).isAtMost(SyncCoordinator.HEARTBEAT_MAX_BACKOFF_MS)
        // Still backed off: the cap must not turn into a tight retry.
        assertThat(waits.last()).isAtLeast(SyncCoordinator.HEARTBEAT_MAX_BACKOFF_MS / 2)
    }

    @Test fun `a healthy heartbeat clears the server's stored playback error`() = runTest {
        status.playbackError = "decoder died"
        runLoop(iterations = 1)
        assertThat(server.storedPlaybackError).isEqualTo("decoder died")

        status.playbackError = null
        runLoop(iterations = 1)
        assertThat(server.storedPlaybackError).isNull()
    }

    @Test fun `a heartbeat with a newer playlist asks for one early poll`() {
        assertThat(SyncCoordinator.shouldPollEarly("v2", running = "v1", alreadyNudged = null)).isTrue()
        // The running loop is still v1 after the early poll failed: no second nudge for v2.
        assertThat(SyncCoordinator.shouldPollEarly("v2", running = "v1", alreadyNudged = "v2")).isFalse()
        // A further booking change is a new version, and earns its own early poll.
        assertThat(SyncCoordinator.shouldPollEarly("v3", running = "v1", alreadyNudged = "v2")).isTrue()
    }

    @Test fun `a matching or missing server version never triggers an early poll`() {
        assertThat(SyncCoordinator.shouldPollEarly("v1", running = "v1", alreadyNudged = null)).isFalse()
        assertThat(SyncCoordinator.shouldPollEarly(null, running = "v1", alreadyNudged = null)).isFalse()
    }
}
