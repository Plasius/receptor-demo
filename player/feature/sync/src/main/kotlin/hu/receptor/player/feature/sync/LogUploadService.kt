package hu.receptor.player.feature.sync

import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.data.network.ScreenshotUpload
import hu.receptor.player.data.network.dto.PlayerCommand
import kotlinx.coroutines.sync.Mutex
import java.io.ByteArrayOutputStream
import java.util.zip.GZIPOutputStream

/**
 * Answers `uploadLog` commands that arrive on the heartbeat (D57).
 *
 * Same lifecycle as a screenshot: the server repeats the command until it has the file or the
 * request expires, so `requestId` is the dedupe key. Only ever on request, one at a time, and
 * nothing it does may disturb playout.
 */
class LogUploadService(
    private val apiSource: ApiSource,
    /** The newest bytes of the log, up to the given size, oldest first. */
    private val readLog: (Int) -> ByteArray,
    private val log: PlayerLog = PlayerLog.NoOp,
) {
    private val lock = Mutex()
    private val settled = LinkedHashSet<String>()
    private val attempts = HashMap<String, Int>()

    suspend fun handle(commands: List<PlayerCommand>) {
        val command = commands.filterIsInstance<PlayerCommand.UploadLog>()
            .firstOrNull { it.requestId !in settled } ?: return
        if (!lock.tryLock()) return
        try {
            runCatching { answer(command.requestId) }.onFailure {
                log.w(TAG, "Log upload ${command.requestId} failed", it)
                countAttempt(command.requestId)
            }
        } finally {
            lock.unlock()
        }
    }

    private suspend fun answer(requestId: String) {
        val api = apiSource.current() ?: return
        var result = api.uploadLog(requestId, gzip(readLog(MAX_RAW_BYTES)))
        if (result == ScreenshotUpload.TooLarge) {
            result = api.uploadLog(requestId, gzip(readLog(SMALLER_RAW_BYTES)))
        }
        when (result) {
            is ScreenshotUpload.Accepted -> {
                log.i(TAG, "Log $requestId uploaded")
                settle(requestId)
            }
            ScreenshotUpload.AlreadyHandled, ScreenshotUpload.TooLarge, is ScreenshotUpload.Rejected -> {
                log.w(TAG, "Log $requestId not taken: $result")
                settle(requestId)
            }
            ScreenshotUpload.CredentialRejected, is ScreenshotUpload.Retry -> {
                log.w(TAG, "Log $requestId upload failed: $result")
                countAttempt(requestId)
            }
        }
    }

    private fun gzip(bytes: ByteArray): ByteArray =
        ByteArrayOutputStream().also { out -> GZIPOutputStream(out).use { it.write(bytes) } }.toByteArray()

    private fun countAttempt(requestId: String) {
        val next = (attempts[requestId] ?: 0) + 1
        attempts[requestId] = next
        if (next >= MAX_ATTEMPTS) settle(requestId)
    }

    private fun settle(requestId: String) {
        settled += requestId
        attempts.remove(requestId)
        while (settled.size > REMEMBERED) settled.remove(settled.first())
    }

    private companion object {
        const val TAG = "LogUpload"
        const val MAX_RAW_BYTES = 4 * 1024 * 1024
        const val SMALLER_RAW_BYTES = 1024 * 1024
        const val MAX_ATTEMPTS = 3
        const val REMEMBERED = 16
    }
}
