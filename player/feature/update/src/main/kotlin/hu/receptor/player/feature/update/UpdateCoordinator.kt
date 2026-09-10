package hu.receptor.player.feature.update

import hu.receptor.player.core.common.FleetStagger
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.time.WallClock
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException
import java.time.ZoneId

/**
 * The self-updater (D40): checks the manifest, downloads and verifies a newer build once,
 * and hands it to the platform inside the install window.
 *
 * Every refusal to act is deliberate and ordered cheapest-first: a unit already on the
 * version, or outside the rollout, never downloads anything; a build the platform refused
 * three times is left alone; and a verified APK waits for the window instead of interrupting
 * a paid loop. The one thing it never does is fetch the same bytes twice.
 */
class UpdateCoordinator(
    private val manifestUrl: HttpUrl,
    /** Must be [UpdateHttp.client] — never the shared client, which carries the device secret. */
    private val client: OkHttpClient,
    private val downloader: UpdateDownloader,
    private val installer: ApkInstaller,
    private val attempts: UpdateAttempts,
    private val deviceId: () -> String?,
    private val assetId: () -> String?,
    private val wallClock: WallClock,
    private val zone: ZoneId = ZoneId.systemDefault(),
    private val window: InstallWindow = InstallWindow(),
    private val allowCleartext: Boolean = false,
    private val io: CoroutineDispatcher = Dispatchers.IO,
    private val log: PlayerLog = PlayerLog.NoOp,
) {

    sealed interface Check {
        data object UpToDate : Check
        data object NotEligible : Check
        data class GaveUp(val versionCode: Long) : Check
        data class Failed(val reason: String) : Check
        data class WaitingForWindow(val versionCode: Long, val msUntilOpen: Long) : Check
        data class Installing(val versionCode: Long) : Check
        data class InstallRefused(val versionCode: Long, val reason: String) : Check
    }

    private val wake = Channel<Unit>(Channel.CONFLATED)

    /** Cuts the current wait short. Used by the debug-only "check now" receiver. */
    fun checkNow() {
        wake.trySend(Unit)
    }

    fun start(scope: CoroutineScope): Job = scope.launch {
        var delayMs = STARTUP_DELAY_MS + FleetStagger.offsetMs(deviceId(), STARTUP_STAGGER_MS)
        while (isActive) {
            withTimeoutOrNull(delayMs) { wake.receive() }
            val check = try {
                checkOnce()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Check.Failed("${e.javaClass.simpleName}: ${e.message}")
            }
            report(check)
            delayMs = nextDelayMs(check)
        }
    }

    suspend fun checkOnce(): Check {
        val manifest = try {
            withContext(io) { fetchManifest() }
        } catch (e: IOException) {
            return Check.Failed("manifest: ${e.message}")
        } catch (e: InvalidManifestException) {
            return Check.Failed("manifest rejected: ${e.message}")
        }

        val installed = installer.installedVersionCode()
        if (manifest.versionCode <= installed) {
            // Installed, or withdrawn in favour of what is running: the cached APK is dead weight.
            downloader.prune(keep = null)
            return Check.UpToDate
        }
        if (!manifest.rollout.includes(assetId(), deviceId())) {
            downloader.prune(keep = null)
            return Check.NotEligible
        }
        val version = manifest.versionCode
        if (attempts.failures(version) >= MAX_INSTALL_ATTEMPTS) return Check.GaveUp(version)

        val apk = when (val outcome = withContext(io) { downloader.fetch(manifest) }) {
            is UpdateDownloader.Outcome.Verified -> outcome.apk
            is UpdateDownloader.Outcome.Failed -> return Check.Failed("download: ${outcome.reason}")
        }
        downloader.prune(keep = manifest.sha256)

        val now = wallClock.nowMs()
        if (!manifest.installNow && !window.isOpen(now, zone)) {
            return Check.WaitingForWindow(version, window.msUntilOpen(now, zone))
        }
        log.i(TAG, "Installing ${manifest.versionName} ($version) over $installed")
        return when (val result = installer.install(apk, manifest)) {
            InstallResult.Committed -> Check.Installing(version)
            is InstallResult.Refused -> {
                attempts.recordFailure(version)
                Check.InstallRefused(version, result.reason)
            }
        }
    }

    internal fun nextDelayMs(check: Check): Long = when (check) {
        // Staggered inside the window, so the fleet does not go dark in the same minute.
        is Check.WaitingForWindow ->
            check.msUntilOpen + FleetStagger.offsetMs(deviceId(), WINDOW_STAGGER_MS)
        is Check.Failed, is Check.InstallRefused -> RETRY_MS
        else -> CHECK_INTERVAL_MS
    }

    private fun fetchManifest(): UpdateManifest {
        // no-cache: a CDN or proxy serving yesterday's manifest would hide a withdrawn release.
        val request = Request.Builder().url(manifestUrl).header("Cache-Control", "no-cache").build()
        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw IOException("HTTP ${response.code}")
            val body = response.body ?: throw IOException("empty response")
            if (body.contentLength() > MAX_MANIFEST_BYTES) throw IOException("manifest too large")
            return UpdateManifest.parse(body.string(), manifestUrl, allowCleartext)
        }
    }

    private fun report(check: Check) = when (check) {
        Check.UpToDate -> log.d(TAG, "Up to date")
        Check.NotEligible -> log.i(TAG, "A newer build exists but this unit is not in its rollout")
        is Check.GaveUp -> log.w(
            TAG, "Not retrying version ${check.versionCode}: refused $MAX_INSTALL_ATTEMPTS times",
        )
        is Check.Failed -> log.w(TAG, "Update check failed: ${check.reason}")
        is Check.WaitingForWindow -> log.i(
            TAG,
            "Version ${check.versionCode} downloaded and verified; " +
                "installs when the window opens in ${check.msUntilOpen / 60_000} min",
        )
        is Check.Installing -> log.i(TAG, "Version ${check.versionCode} accepted; expecting a restart")
        is Check.InstallRefused -> log.e(
            TAG, "Install of version ${check.versionCode} refused: ${check.reason}",
        )
    }

    internal companion object {
        const val TAG = "Updater"
        const val MAX_INSTALL_ATTEMPTS = 3
        const val MAX_MANIFEST_BYTES = 64 * 1024L
        const val CHECK_INTERVAL_MS = 6 * 60 * 60_000L
        const val RETRY_MS = 30 * 60_000L
        const val STARTUP_DELAY_MS = 5 * 60_000L
        const val STARTUP_STAGGER_MS = 30 * 60_000L
        const val WINDOW_STAGGER_MS = 60 * 60_000L
    }
}
