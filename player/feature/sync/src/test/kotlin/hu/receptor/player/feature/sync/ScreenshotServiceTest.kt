package hu.receptor.player.feature.sync

import com.google.common.truth.Truth.assertThat
import hu.receptor.player.data.network.DeviceSecretStore
import hu.receptor.player.data.network.PlayerApiFactory
import hu.receptor.player.testing.FakeClock
import hu.receptor.player.data.network.dto.PlayerCommand
import hu.receptor.player.testing.FakeReceptorServer
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * The server repeats a screenshot command on every heartbeat until it has the image, so the
 * properties that matter are about *not* acting: never capturing the same request twice,
 * never retrying one the operator has stopped waiting for, and never letting a capture that
 * cannot succeed keep trying forever.
 */
class ScreenshotServiceTest {

    private val server = FakeReceptorServer()
    private lateinit var service: ScreenshotService
    private val captures = mutableListOf<Pair<Int, Int>>()   // size, quality

    /** Produces a JPEG of a configurable size, so the over-size path has something to refuse. */
    private var captureBytes = 10_000
    private var captureFails = false

    private val capturer = ScreenCapturer { _, _, quality ->
        if (captureFails) null else {
            val size = if (quality >= 60) captureBytes else captureBytes / 4
            captures += size to quality
            ByteArray(size) { 0x7F }
        }
    }

    private val secrets = object : DeviceSecretStore {
        override fun deviceSecret() = "device-secret"
        override fun deviceId() = "device-1"
        override fun store(deviceId: String, deviceSecret: String, assetId: String) = Unit
        override fun clear() = Unit
    }

    @Before
    fun setUp() {
        server.start()
        server.deviceSecret = "device-secret"
        val api = PlayerApiFactory.create(
            baseUrl = server.baseUrl(),
            client = PlayerApiFactory.okHttpClient(secrets),
            wallClock = FakeClock(),
        )
        service = ScreenshotService({ api }, capturer, captureDelayMs = { 0L })
    }

    @After
    fun tearDown() = server.shutdown()

    private fun shot(id: String = "req-1") = PlayerCommand.Screenshot(id, 320, 180)

    @Test
    fun `captures once and uploads the bytes`() = runTest {
        service.handle(listOf(shot()))

        assertThat(captures).hasSize(1)
        assertThat(server.screenshots).hasSize(1)
        assertThat(server.screenshots.single().requestId).isEqualTo("req-1")
        assertThat(server.screenshots.single().bytes).isEqualTo(10_000)
    }

    @Test
    fun `a repeated command is never captured twice`() = runTest {
        repeat(4) { service.handle(listOf(shot())) }

        assertThat(captures).hasSize(1)
        assertThat(server.screenshots).hasSize(1)
    }

    @Test
    fun `a new request id is a new capture`() = runTest {
        service.handle(listOf(shot("req-1")))
        service.handle(listOf(shot("req-2")))

        assertThat(server.screenshots.map { it.requestId }).containsExactly("req-1", "req-2")
    }

    @Test
    fun `uploads raw JPEG bytes, not multipart or base64`() = runTest {
        service.handle(listOf(shot()))

        assertThat(server.screenshots.single().contentType).isEqualTo("image/jpeg")
    }

    @Test
    fun `an over-size image is re-encoded once at lower quality`() = runTest {
        captureBytes = 200 * 1024

        service.handle(listOf(shot()))

        assertThat(captures.map { it.second }).containsExactly(60, 40).inOrder()
        assertThat(server.screenshots).hasSize(1)
        assertThat(server.screenshots.single().bytes).isEqualTo(50 * 1024)
    }

    @Test
    fun `an image that stays over the cap is dropped, not uploaded`() = runTest {
        captureBytes = 2 * 1024 * 1024

        service.handle(listOf(shot()))
        service.handle(listOf(shot()))   // redelivered: must not try again

        assertThat(captures.map { it.second }).containsExactly(60, 40).inOrder()
        assertThat(server.screenshots).isEmpty()
    }

    @Test
    fun `a 409 settles the request without retrying`() = runTest {
        server.forcedScreenshotStatus = 409

        service.handle(listOf(shot()))
        service.handle(listOf(shot()))

        assertThat(captures).hasSize(1)
        assertThat(server.screenshotRequests.get()).isEqualTo(1)
    }

    @Test
    fun `a 413 is retried once with a smaller image`() = runTest {
        server.forcedScreenshotStatus = 413

        service.handle(listOf(shot()))

        assertThat(captures.map { it.second }).containsExactly(60, 40).inOrder()
        assertThat(server.screenshotRequests.get()).isEqualTo(2)
    }

    @Test
    fun `a 422 is dropped and never retried`() = runTest {
        server.forcedScreenshotStatus = 422

        service.handle(listOf(shot()))
        service.handle(listOf(shot()))

        assertThat(server.screenshotRequests.get()).isEqualTo(1)
    }

    @Test
    fun `a server error is retried while the command keeps arriving`() = runTest {
        server.forcedScreenshotStatus = 503

        service.handle(listOf(shot()))
        service.handle(listOf(shot()))

        assertThat(server.screenshotRequests.get()).isEqualTo(2)

        // ...but not forever: a command that cannot succeed is eventually left alone.
        service.handle(listOf(shot()))
        service.handle(listOf(shot()))
        assertThat(server.screenshotRequests.get()).isEqualTo(3)
    }

    @Test
    fun `a failed capture is survivable and bounded`() = runTest {
        captureFails = true

        repeat(5) { service.handle(listOf(shot())) }

        assertThat(server.screenshots).isEmpty()
    }
}
