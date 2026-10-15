package hu.receptor.player.feature.sync

import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.data.network.ScreenshotUpload
import hu.receptor.player.data.network.dto.PlayerCommand
import kotlinx.coroutines.sync.Mutex

/**
 * Answers screenshot commands that arrive on the heartbeat.
 *
 * The server repeats a command on every heartbeat until it has the image or the request
 * expires, so this has to be idempotent on its own side: `requestId` is the dedupe key, and
 * a request that has been answered — or deliberately given up on — is never captured twice.
 * Everything here is in memory. A screenshot queued to disk would be answering a question
 * about a screen as it was an hour ago, which is worth less than the storage it costs.
 *
 * Nothing it does may disturb playout: one capture at a time, failures swallowed and logged.
 */
class ScreenshotService(
    private val apiSource: ApiSource,
    private val capturer: ScreenCapturer,
    private val log: PlayerLog = PlayerLog.NoOp,
    /**
     * How long to wait before capturing. The request arrives with the heartbeat, every 60 s —
     * the same length as the loop — so capturing at once always lands on the same slot. On the
     * demo panel five presses in a row all showed slot 5. A random wait within one loop shows
     * a different slot each time; requests live for five minutes, so there is room.
     */
    private val captureDelayMs: () -> Long = { kotlin.random.Random.nextLong(0, CAPTURE_SPREAD_MS) },
) {

    private val lock = Mutex()
    /** Request ids already settled, oldest first. Bounded: a command lives five minutes. */
    private val settled = LinkedHashSet<String>()
    private val attempts = LinkedHashMap<String, Int>()

    /**
     * Handles one heartbeat's worth of commands.
     *
     * Single-flight by design. A second heartbeat arriving mid-capture simply returns: the
     * command is still being delivered, so the next one picks it up, and two concurrent 4K
     * copies on a quad A55 is exactly the cost playout cannot absorb.
     */
    suspend fun handle(commands: List<PlayerCommand>) {
        if (commands.isEmpty()) return
        if (!lock.tryLock()) return
        try {
            commands.filterIsInstance<PlayerCommand.Screenshot>()
                .firstOrNull { it.requestId !in settled }
                ?.let { runCatching { answer(it) }.onFailure { e -> fail(it, e) } }
        } finally {
            lock.unlock()
        }
    }

    private fun fail(command: PlayerCommand.Screenshot, error: Throwable) {
        log.w(TAG, "Screenshot ${command.requestId} failed", error)
        countAttempt(command.requestId)
    }

    private suspend fun answer(command: PlayerCommand.Screenshot) {
        val api = apiSource.current() ?: return
        kotlinx.coroutines.delay(captureDelayMs())
        var quality = QUALITY_FIRST
        var jpeg = capture(command, quality) ?: run {
            log.w(TAG, "Screenshot ${command.requestId}: nothing to capture")
            countAttempt(command.requestId)
            return
        }

        if (jpeg.size > MAX_BYTES) {
            quality = QUALITY_SECOND
            jpeg = capture(command, quality) ?: return
            if (jpeg.size > MAX_BYTES) {
                // Dropped rather than sent: the server would refuse it, and a smaller image
                // than this is no longer worth the bytes on a metered link.
                log.w(TAG, "Screenshot ${command.requestId}: ${jpeg.size} B still over cap; dropped")
                settle(command.requestId)
                return
            }
        }

        when (val result = api.screenshot(command.requestId, jpeg)) {
            is ScreenshotUpload.Accepted -> {
                log.i(TAG, "Screenshot ${command.requestId} uploaded (${jpeg.size} B)")
                settle(command.requestId)
            }
            ScreenshotUpload.AlreadyHandled -> {
                // The operator has one, or stopped waiting. Retrying would upload an image
                // nobody is looking at.
                log.i(TAG, "Screenshot ${command.requestId} no longer wanted")
                settle(command.requestId)
            }
            ScreenshotUpload.TooLarge -> {
                if (quality == QUALITY_FIRST) {
                    val smaller = capture(command, QUALITY_SECOND)
                    if (smaller != null && api.screenshot(command.requestId, smaller) is ScreenshotUpload.Accepted) {
                        log.i(TAG, "Screenshot ${command.requestId} uploaded smaller (${smaller.size} B)")
                        settle(command.requestId)
                        return
                    }
                }
                log.w(TAG, "Screenshot ${command.requestId}: server refused the size")
                settle(command.requestId)
            }
            is ScreenshotUpload.Rejected -> {
                log.e(TAG, "Screenshot ${command.requestId} rejected: ${result.detail}")
                settle(command.requestId)
            }
            ScreenshotUpload.CredentialRejected -> {
                // The heartbeat loop owns credential recovery; this just stops trying.
                log.w(TAG, "Screenshot ${command.requestId}: credential rejected")
                countAttempt(command.requestId)
            }
            is ScreenshotUpload.Retry -> {
                log.w(TAG, "Screenshot ${command.requestId} upload failed: ${result.reason}")
                countAttempt(command.requestId)
            }
        }
    }

    private suspend fun capture(command: PlayerCommand.Screenshot, quality: Int): ByteArray? =
        capturer.captureJpeg(command.width, command.height, quality)

    /**
     * A command that keeps failing is eventually left alone.
     *
     * Without this, a device whose capture never works would try again on every heartbeat
     * for the command's whole five-minute life, and again for the next request, forever.
     */
    private fun countAttempt(requestId: String) {
        val next = (attempts[requestId] ?: 0) + 1
        attempts[requestId] = next
        if (next >= MAX_ATTEMPTS) {
            log.w(TAG, "Screenshot $requestId: giving up after $next attempts")
            settle(requestId)
        }
        while (attempts.size > REMEMBERED) attempts.remove(attempts.keys.first())
    }

    private fun settle(requestId: String) {
        settled += requestId
        attempts.remove(requestId)
        while (settled.size > REMEMBERED) settled.remove(settled.first())
    }

    private companion object {
        const val TAG = "Screenshot"
        const val QUALITY_FIRST = 60
        const val QUALITY_SECOND = 40
        const val MAX_BYTES = 128 * 1024
        const val MAX_ATTEMPTS = 3
        const val CAPTURE_SPREAD_MS = 60_000L

        /** Commands expire in five minutes; this is several heartbeats' worth of history. */
        const val REMEMBERED = 64
    }
}
