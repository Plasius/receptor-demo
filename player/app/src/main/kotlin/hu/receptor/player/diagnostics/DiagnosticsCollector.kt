package hu.receptor.player.diagnostics

import android.content.Context
import android.os.StatFs
import android.os.SystemClock
import hu.receptor.player.BuildConfig
import hu.receptor.player.config.PlayerConfigStore
import hu.receptor.player.core.common.MemoryMonitor
import hu.receptor.player.data.media.MediaFileStore
import hu.receptor.player.data.media.MediaTransferStats
import hu.receptor.player.data.network.DeviceSecretStore
import hu.receptor.player.playout.PlayoutController
import hu.receptor.player.status.PlayerStatus
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Gathers the current state of the device for the diagnostics overlay.
 *
 * Reads only cheap, already-in-memory values plus a couple of filesystem stats. It runs on
 * the main thread when a technician taps the corner, so nothing here may touch the network
 * or the database.
 */
@Singleton
class DiagnosticsCollector @Inject constructor(
    @ApplicationContext private val context: Context,
    private val config: PlayerConfigStore,
    private val secrets: DeviceSecretStore,
    private val files: MediaFileStore,
    private val stats: MediaTransferStats,
    private val memory: MemoryMonitor,
) {

    fun report(): DiagnosticsReport {
        val display = PlayerStatus.display.value
        val loop = PlayoutController.readyLoop.value

        return DiagnosticsReport(
            assetId = PlayerStatus.assetId,
            deviceId = secrets.deviceId(),
            serverUrl = config.serverUrl,
            appVersion = BuildConfig.VERSION_NAME,
            registered = secrets.deviceSecret() != null,
            heartbeatOk = display.heartbeatOk,
            deactivated = display.deactivated,
            clockDriftWarning = display.clockDriftWarning,
            clockOffsetMs = PlayerStatus.clockOffsetMs,
            serverPlaylistVersion = PlayerStatus.serverPlaylistVersion,
            activePlaylistVersion = PlayerStatus.activePlaylistVersion,
            loopFingerprint = loop?.fingerprint?.value,
            slotCount = loop?.slots?.size ?: 0,
            decoderSummary = PlayerStatus.decoderSummary,
            cacheFileCount = files.listStoredHashes().size,
            cacheBytes = files.totalBytes(),
            bytesDownloaded = stats.bytesDownloaded,
            mediaRequests = stats.requestsIssued,
            cacheHits = stats.cacheHits,
            transferMonth = stats.month,
            pendingPlayLogHours = PlayerStatus.pendingPlayLogHours,
            p99LatenessMs = PlayerStatus.p99LatenessMs,
            freeStorageBytes = runCatching {
                StatFs(context.filesDir.absolutePath).availableBytes
            }.getOrDefault(0L),
            memory = memory.latest(),
            suspectedLeak = memory.suspectedLeak(),
            lastError = display.lastError ?: PlayerStatus.lastPlaybackError,
            uptimeMs = SystemClock.elapsedRealtime(),
        )
    }
}
