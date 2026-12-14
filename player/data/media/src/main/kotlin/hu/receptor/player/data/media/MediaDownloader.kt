package hu.receptor.player.data.media

import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.model.ContentHash
import hu.receptor.player.core.model.MediaRef
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile

/** What happened to one download attempt. */
internal sealed interface DownloadOutcome {
    data object Verified : DownloadOutcome
    /** Hash mismatch after a complete transfer. Never entered into a loop. */
    data object Corrupt : DownloadOutcome
    /** 404 — the asset is gone server-side. */
    data object Unavailable : DownloadOutcome
    data class Failed(val reason: String) : DownloadOutcome
    /** 401/403: stop the whole sync pass and hand it to the auth handler. */
    data object AuthRejected : DownloadOutcome
}

/**
 * Fetches one creative and publishes it into the cache, or fails without touching it.
 *
 * `internal` on purpose: this type is not visible outside `:data:media`, so no other module
 * can construct a media request even by accident. Kotlin's `internal` is module-scoped, so
 * that is a compile-time guarantee rather than a convention.
 */
internal class MediaDownloader(
    private val client: OkHttpClient,
    private val baseUrl: String,
    private val files: MediaFileStore,
    private val gate: MediaFetchGate,
    private val stats: MediaTransferStats,
    private val log: PlayerLog,
) {

    suspend fun download(ref: MediaRef): DownloadOutcome {
        // Layer 3. Throws rather than returning a value: this is a programming error, not
        // a runtime condition, and it must be loud.
        gate.authorize(ref.contentHash)

        val part = files.partFile(ref.contentHash)
        var resumeFrom = files.partLength(ref.contentHash)

        // A stale part longer than the asset can only be junk; the server would answer 416
        // anyway, since it does not clamp.
        if (resumeFrom >= ref.sizeBytes) {
            files.deletePart(ref.contentHash)
            resumeFrom = 0
        }

        val outcome = transfer(ref, part, resumeFrom)
        if (outcome != DownloadOutcome.Verified) return outcome

        // Verify by reading the completed file back. Only after it matches does anything
        // enter the cache directory.
        val actual = files.hashOfPart(ref.contentHash)
        if (actual != ref.contentHash) {
            log.e(TAG, "Hash mismatch for ${ref.assetId}: expected ${ref.contentHash}, got $actual")
            files.deletePart(ref.contentHash)
            return DownloadOutcome.Corrupt
        }

        return if (files.commit(ref.contentHash)) DownloadOutcome.Verified
        else DownloadOutcome.Failed("commit failed")
    }

    private fun transfer(ref: MediaRef, part: File, resumeFrom: Long): DownloadOutcome {
        val builder = Request.Builder().url("${baseUrl.trimEnd('/')}/api/player/media/${ref.assetId}")
        if (resumeFrom > 0) {
            // ONLY ever open-ended. The server returns 416 whenever `end >= size` and does
            // not clamp, so a closed range risks a 416 that is indistinguishable from a
            // genuinely stale part file. With `bytes=N-`, a 416 unambiguously means the
            // part is too long, which is handled by restarting from zero.
            builder.header("Range", "bytes=$resumeFrom-")
        }

        stats.recordRequest()

        return try {
            client.newCall(builder.build()).execute().use { response ->
                when (response.code) {
                    200 -> {
                        // The server ignored our Range, so the body is the whole file and
                        // whatever we had is not a prefix of it.
                        writeBody(response, part, append = false, ref)
                        DownloadOutcome.Verified
                    }
                    206 -> {
                        writeBody(response, part, append = resumeFrom > 0, ref)
                        DownloadOutcome.Verified
                    }
                    401, 403 -> DownloadOutcome.AuthRejected
                    404 -> DownloadOutcome.Unavailable
                    416 -> {
                        // Only reachable when our part file is at least as long as the
                        // asset — the part is stale. Discard and start over.
                        log.w(TAG, "416 for ${ref.assetId}; discarding stale part")
                        files.deletePart(ref.contentHash)
                        DownloadOutcome.Failed("stale part discarded")
                    }
                    else -> DownloadOutcome.Failed("HTTP ${response.code}")
                }
            }
        } catch (e: IOException) {
            // Partial bytes are kept deliberately: on a congested 2.4 GHz link, resuming
            // is the difference between one 31 MB transfer and several.
            DownloadOutcome.Failed("transport: ${e.message}")
        }
    }

    private fun writeBody(
        response: okhttp3.Response,
        part: File,
        append: Boolean,
        ref: MediaRef,
    ) {
        part.parentFile?.mkdirs()
        var written = 0L
        RandomAccessFile(part, "rw").use { out ->
            if (append) out.seek(out.length()) else out.setLength(0)
            response.body?.byteStream()?.use { input ->
                val buffer = ByteArray(BUFFER_BYTES)
                while (true) {
                    val read = input.read(buffer)
                    if (read <= 0) break
                    out.write(buffer, 0, read)
                    written += read
                }
            }
        }
        stats.recordBytes(written)
        log.d(TAG, "Transferred $written bytes for ${ref.assetId}")
    }

    private companion object {
        const val TAG = "MediaDownloader"
        const val BUFFER_BYTES = 64 * 1024
    }
}
