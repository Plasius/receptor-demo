package hu.receptor.player.feature.update

import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.model.ContentHash
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.security.MessageDigest

/**
 * Fetches an APK once, verifies it, and keeps it until it is installed or withdrawn.
 *
 * The same discipline as the creative cache, for the same reason. Files are named by content
 * hash, and a `.apk` only ever appears by renaming a part file whose length and SHA-256 both
 * matched — so an existing `.apk` of the right length *is* the verified download, and a check
 * that finds it costs no bandwidth at all. Interrupted transfers resume with an open-ended
 * `Range`; a body longer than the manifest promised is cut off rather than written.
 */
class UpdateDownloader(
    private val client: OkHttpClient,
    private val dir: File,
    private val log: PlayerLog = PlayerLog.NoOp,
) {

    sealed interface Outcome {
        data class Verified(val apk: File) : Outcome
        data class Failed(val reason: String) : Outcome
    }

    fun cached(manifest: UpdateManifest): File? =
        apkFile(manifest.sha256).takeIf { it.isFile && it.length() == manifest.sizeBytes }

    fun fetch(manifest: UpdateManifest): Outcome {
        cached(manifest)?.let { return Outcome.Verified(it) }
        dir.mkdirs()
        val part = partFile(manifest.sha256)
        // Complete but never verified — a crash between the last byte and the rename. Verify
        // it rather than throw away a whole download.
        if (part.length() == manifest.sizeBytes) return verifyAndCommit(manifest, part)
        if (part.length() > manifest.sizeBytes) part.delete()

        val resumeFrom = part.length()
        val request = Request.Builder().url(manifest.apkUrl)
            .apply { if (resumeFrom > 0) header("Range", "bytes=$resumeFrom-") }
            .build()
        try {
            client.newCall(request).execute().use { response ->
                val append = when (response.code) {
                    200 -> false
                    206 -> {
                        if (rangeStart(response) != resumeFrom) {
                            part.delete()
                            return Outcome.Failed("server resumed at the wrong offset; restarting")
                        }
                        true
                    }
                    416 -> {
                        part.delete()
                        return Outcome.Failed("416: stale partial download discarded")
                    }
                    else -> return Outcome.Failed("HTTP ${response.code}")
                }
                if (resumeFrom > 0) log.i(TAG, "Resuming update download at $resumeFrom bytes")
                if (!write(response, part, append, manifest.sizeBytes)) {
                    part.delete()
                    return Outcome.Failed("body larger than the manifest's ${manifest.sizeBytes} bytes")
                }
            }
        } catch (e: IOException) {
            // The part file keeps what arrived; the next attempt resumes from there.
            return Outcome.Failed("network: ${e.message}")
        }
        return verifyAndCommit(manifest, part)
    }

    /** Deletes every downloaded file except the one for [keep]. */
    fun prune(keep: ContentHash?) {
        dir.listFiles()?.forEach { file ->
            if (keep == null || !file.name.startsWith(keep.hex)) file.delete()
        }
    }

    private fun verifyAndCommit(manifest: UpdateManifest, part: File): Outcome {
        if (part.length() != manifest.sizeBytes) {
            return Outcome.Failed("incomplete: ${part.length()} of ${manifest.sizeBytes} bytes")
        }
        val actual = sha256(part)
        if (actual != manifest.sha256) {
            part.delete()
            return Outcome.Failed("hash mismatch: got ${actual.hex}")
        }
        FileOutputStream(part, true).use { it.fd.sync() }
        val apk = apkFile(manifest.sha256)
        if (!part.renameTo(apk)) return Outcome.Failed("could not commit the verified download")
        return Outcome.Verified(apk)
    }

    private fun write(response: Response, part: File, append: Boolean, limit: Long): Boolean {
        val body = response.body ?: return true
        var total = if (append) part.length() else 0L
        FileOutputStream(part, append).use { out ->
            body.byteStream().use { input ->
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    val n = input.read(buffer)
                    if (n < 0) break
                    if (total + n > limit) return false
                    out.write(buffer, 0, n)
                    total += n
                }
            }
        }
        return true
    }

    private fun rangeStart(response: Response): Long? =
        response.header("Content-Range")
            ?.let { Regex("""bytes (\d+)-""").find(it)?.groupValues?.get(1)?.toLongOrNull() }

    private fun sha256(file: File): ContentHash {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buffer)
                if (n < 0) break
                digest.update(buffer, 0, n)
            }
        }
        return ContentHash.parse(digest.digest().joinToString("") { "%02x".format(it) })
    }

    private fun apkFile(hash: ContentHash) = File(dir, "${hash.hex}.apk")
    private fun partFile(hash: ContentHash) = File(dir, "${hash.hex}.part")

    private companion object {
        const val TAG = "UpdateDownloader"
    }
}
