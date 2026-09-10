package hu.receptor.player.feature.update

import com.google.common.truth.Truth.assertThat
import hu.receptor.player.core.time.WallClock
import kotlinx.coroutines.test.runTest
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import okio.Buffer
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.security.MessageDigest
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.random.Random

/**
 * The updater against a real HTTP server. The property that matters most is the one the
 * creative cache has: a unit that has already fetched a build never fetches it again,
 * however many times it checks.
 */
class UpdateCoordinatorTest {

    @get:Rule val tmp = TemporaryFolder()

    private val budapest = ZoneId.of("Europe/Budapest")
    private fun at(hour: Int) =
        ZonedDateTime.of(2026, 9, 10, hour, 0, 0, 0, budapest).toInstant().toEpochMilli()

    private val apk = Random(40).nextBytes(300_000)
    private val server = MockWebServer()
    private val apkRequests = CopyOnWriteArrayList<RecordedRequest>()
    private val allRequests = CopyOnWriteArrayList<RecordedRequest>()

    private var manifestVersion = 2L
    private var manifestExtra = ""
    private var servedApk = apk
    private var disconnectFirstApkRequest = false

    private var now = at(12)
    private val installer = FakeInstaller()
    private val attempts = MemoryAttempts()
    private var assetId: String? = "TESZT-01"

    @Before
    fun setUp() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                allRequests += request
                return when (request.path) {
                    "/manifest.json" -> MockResponse().setBody(
                        """{"versionCode":$manifestVersion,"versionName":"0.2.$manifestVersion",
                           |"apkUrl":"player.apk","sha256":"${sha256(apk)}",
                           |"sizeBytes":${apk.size}$manifestExtra}""".trimMargin(),
                    )
                    "/player.apk" -> {
                        apkRequests += request
                        apkResponse(request)
                    }
                    else -> MockResponse().setResponseCode(404)
                }
            }
        }
        server.start()
    }

    @After
    fun tearDown() = server.shutdown()

    private fun apkResponse(request: RecordedRequest): MockResponse {
        if (disconnectFirstApkRequest && apkRequests.size == 1) {
            return MockResponse().setBody(Buffer().write(servedApk))
                .setSocketPolicy(SocketPolicy.DISCONNECT_DURING_RESPONSE_BODY)
        }
        val start = request.getHeader("Range")?.removePrefix("bytes=")?.removeSuffix("-")?.toInt()
        return if (start == null) {
            MockResponse().setBody(Buffer().write(servedApk))
        } else {
            MockResponse().setResponseCode(206)
                .setHeader("Content-Range", "bytes $start-${servedApk.size - 1}/${servedApk.size}")
                .setBody(Buffer().write(servedApk.copyOfRange(start, servedApk.size)))
        }
    }

    private val updateDir: File get() = File(tmp.root, "updates")

    private fun coordinator(client: OkHttpClient = UpdateHttp.client(OkHttpClient())) =
        UpdateCoordinator(
            manifestUrl = server.url("/manifest.json"),
            client = client,
            downloader = UpdateDownloader(client, updateDir),
            installer = installer,
            attempts = attempts,
            deviceId = { "device-1" },
            assetId = { assetId },
            wallClock = WallClock { now },
            zone = budapest,
            allowCleartext = true,
        )

    @Test
    fun `an up-to-date unit never downloads the APK`() = runTest {
        installer.installed = 2

        repeat(5) { assertThat(coordinator().checkOnce()).isEqualTo(UpdateCoordinator.Check.UpToDate) }

        assertThat(apkRequests).isEmpty()
    }

    @Test
    fun `a newer build downloads once, verified, and installs`() = runTest {
        manifestExtra = ""","installNow":true"""

        val check = coordinator().checkOnce()

        assertThat(check).isEqualTo(UpdateCoordinator.Check.Installing(2))
        assertThat(apkRequests).hasSize(1)
        assertThat(installer.installedBytes.single()).isEqualTo(apk)
    }

    @Test
    fun `checks while waiting for the window download the APK exactly once`() = runTest {
        val updater = coordinator()

        repeat(10) {
            assertThat(updater.checkOnce()).isInstanceOf(UpdateCoordinator.Check.WaitingForWindow::class.java)
        }
        assertThat(apkRequests).hasSize(1)
        assertThat(installer.installedBytes).isEmpty()

        now = at(3)
        assertThat(updater.checkOnce()).isEqualTo(UpdateCoordinator.Check.Installing(2))
        assertThat(apkRequests).hasSize(1)
    }

    @Test
    fun `a corrupted download is discarded and never installed`() = runTest {
        manifestExtra = ""","installNow":true"""
        servedApk = apk.copyOf().also { it[1234] = (it[1234] + 1).toByte() }

        val check = coordinator().checkOnce()

        assertThat(check).isInstanceOf(UpdateCoordinator.Check.Failed::class.java)
        assertThat(installer.installedBytes).isEmpty()
        assertThat(updateDir.listFiles().orEmpty()).isEmpty()
    }

    @Test
    fun `an interrupted download resumes where it stopped`() = runTest {
        manifestExtra = ""","installNow":true"""
        disconnectFirstApkRequest = true
        val updater = coordinator()

        assertThat(updater.checkOnce()).isInstanceOf(UpdateCoordinator.Check.Failed::class.java)
        assertThat(updater.checkOnce()).isEqualTo(UpdateCoordinator.Check.Installing(2))

        val resumedAt = apkRequests[1].getHeader("Range")!!.removePrefix("bytes=").removeSuffix("-").toLong()
        assertThat(resumedAt).isGreaterThan(0L)
        assertThat(installer.installedBytes.single()).isEqualTo(apk)
    }

    @Test
    fun `a body longer than the manifest promised is cut off`() = runTest {
        manifestExtra = ""","installNow":true"""
        servedApk = apk + ByteArray(10_000)

        assertThat(coordinator().checkOnce()).isInstanceOf(UpdateCoordinator.Check.Failed::class.java)
        assertThat(installer.installedBytes).isEmpty()
        assertThat(updateDir.listFiles().orEmpty()).isEmpty()
    }

    @Test
    fun `a unit outside the rollout downloads nothing`() = runTest {
        manifestExtra = ""","rollout":{"assetIds":["TOTEM-07"]},"installNow":true"""

        assertThat(coordinator().checkOnce()).isEqualTo(UpdateCoordinator.Check.NotEligible)
        assertThat(apkRequests).isEmpty()
    }

    @Test
    fun `a named canary unit gets the build`() = runTest {
        manifestExtra = ""","rollout":{"assetIds":["TESZT-01"]},"installNow":true"""

        assertThat(coordinator().checkOnce()).isEqualTo(UpdateCoordinator.Check.Installing(2))
    }

    @Test
    fun `a build the platform keeps refusing is given up after three attempts`() = runTest {
        manifestExtra = ""","installNow":true"""
        installer.result = InstallResult.Refused("INSTALL_FAILED_UPDATE_INCOMPATIBLE")
        val updater = coordinator()

        repeat(3) {
            assertThat(updater.checkOnce()).isInstanceOf(UpdateCoordinator.Check.InstallRefused::class.java)
        }
        assertThat(updater.checkOnce()).isEqualTo(UpdateCoordinator.Check.GaveUp(2))
        assertThat(installer.installedBytes).hasSize(3)
        assertThat(apkRequests).hasSize(1)

        // A fixed build gets its own attempts.
        manifestVersion = 3
        installer.result = InstallResult.Committed
        assertThat(updater.checkOnce()).isEqualTo(UpdateCoordinator.Check.Installing(3))
    }

    @Test
    fun `a withdrawn release removes the cached APK`() = runTest {
        val updater = coordinator()
        updater.checkOnce()
        assertThat(updateDir.listFiles().orEmpty()).hasLength(1)

        manifestVersion = 1

        assertThat(updater.checkOnce()).isEqualTo(UpdateCoordinator.Check.UpToDate)
        assertThat(updateDir.listFiles().orEmpty()).isEmpty()
    }

    @Test
    fun `update requests never carry the device secret`() = runTest {
        manifestExtra = ""","installNow":true"""
        val shared = OkHttpClient.Builder()
            .addInterceptor { chain ->
                chain.proceed(chain.request().newBuilder().header("Authorization", "Bearer secret").build())
            }
            .build()

        coordinator(UpdateHttp.client(shared)).checkOnce()

        assertThat(allRequests).isNotEmpty()
        assertThat(allRequests.all { it.getHeader("Authorization") == null }).isTrue()
    }

    @Test
    fun `a failed check retries in half an hour, a quiet one in six`() {
        val updater = coordinator()
        assertThat(updater.nextDelayMs(UpdateCoordinator.Check.Failed("x")))
            .isEqualTo(UpdateCoordinator.RETRY_MS)
        assertThat(updater.nextDelayMs(UpdateCoordinator.Check.UpToDate))
            .isEqualTo(UpdateCoordinator.CHECK_INTERVAL_MS)
        val wait = updater.nextDelayMs(UpdateCoordinator.Check.WaitingForWindow(2, 1_000))
        assertThat(wait).isIn(1_000L..1_000L + UpdateCoordinator.WINDOW_STAGGER_MS)
    }

    private class FakeInstaller : ApkInstaller {
        var installed = 1L
        var result: InstallResult = InstallResult.Committed
        val installedBytes = mutableListOf<ByteArray>()
        override fun installedVersionCode() = installed
        override suspend fun install(apk: File, manifest: UpdateManifest): InstallResult {
            installedBytes += apk.readBytes()
            return result
        }
    }

    private class MemoryAttempts : UpdateAttempts {
        private val counts = mutableMapOf<Long, Int>()
        override fun failures(versionCode: Long) = counts[versionCode] ?: 0
        override fun recordFailure(versionCode: Long) {
            counts[versionCode] = failures(versionCode) + 1
        }
    }

    private fun sha256(bytes: ByteArray) =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
}
