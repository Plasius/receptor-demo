package hu.receptor.player.feature.sync

import com.google.common.truth.Truth.assertThat
import hu.receptor.player.data.network.DeviceSecretStore
import hu.receptor.player.data.network.PlayerApiFactory
import hu.receptor.player.data.network.dto.PlayerCommand
import hu.receptor.player.testing.FakeClock
import hu.receptor.player.testing.FakeReceptorServer
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Before
import org.junit.Test
import java.util.zip.GZIPInputStream

class LogUploadServiceTest {

    private val server = FakeReceptorServer()
    private val asked = mutableListOf<Int>()
    private lateinit var service: LogUploadService

    private val secrets = object : DeviceSecretStore {
        override fun deviceSecret() = "device-secret"
        override fun deviceId() = "device-1"
        override fun store(deviceId: String, deviceSecret: String, assetId: String) = Unit
        override fun clear() = Unit
    }

    @Before fun setUp() {
        server.start()
        server.deviceSecret = "device-secret"
        val api = PlayerApiFactory.create(server.baseUrl(), PlayerApiFactory.okHttpClient(secrets), FakeClock())
        service = LogUploadService({ api }, { max -> asked += max; "player log".toByteArray() })
    }

    @After fun tearDown() = server.shutdown()

    private val command = listOf(PlayerCommand.UploadLog("req-1"))

    @Test fun `sends the log gzipped against the request`() = runTest {
        service.handle(command)

        val received = server.logs.single()
        assertThat(received.requestId).isEqualTo("req-1")
        assertThat(received.contentType).isEqualTo("application/gzip")
        assertThat(GZIPInputStream(received.body.inputStream()).readBytes().decodeToString()).isEqualTo("player log")
    }

    @Test fun `a repeated command uploads once`() = runTest {
        repeat(3) { service.handle(command) }

        assertThat(server.logs).hasSize(1)
    }

    @Test fun `no command, no upload`() = runTest {
        service.handle(listOf(PlayerCommand.Reboot("req-2")))

        assertThat(server.logs).isEmpty()
        assertThat(asked).isEmpty()
    }

    @Test fun `too large gets one smaller try`() = runTest {
        server.forcedLogStatuses += 413

        service.handle(command)
        service.handle(command)

        assertThat(server.logs).hasSize(2)
        assertThat(asked[1]).isLessThan(asked[0])
    }

    @Test fun `a request nobody wants any more is dropped`() = runTest {
        server.forcedLogStatuses += 409

        service.handle(command)
        service.handle(command)

        assertThat(server.logs).hasSize(1)
    }

    @Test fun `a failing upload gives up after three tries`() = runTest {
        repeat(5) { server.forcedLogStatuses += 500 }

        repeat(5) { service.handle(command) }

        assertThat(server.logs).hasSize(3)
    }
}
