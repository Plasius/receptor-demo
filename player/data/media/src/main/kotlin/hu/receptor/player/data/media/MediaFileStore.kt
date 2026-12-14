package hu.receptor.player.data.media

import hu.receptor.player.core.model.ContentHash
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest

/**
 * Content-addressed storage on local disk.
 *
 * Layout:
 * ```
 *   <root>/media/<64-hex>        final, complete, hash-verified
 *   <root>/media/tmp/<64-hex>.part   in progress
 * ```
 *
 * The filename **is** the content hash, so a cache hit is a single `exists()` — no database
 * round trip and, critically, no network round trip. "Do I already have this?" cannot even
 * be phrased in terms of anything but content.
 *
 * The invariant everything else relies on: **a file in `media/` is complete and verified.**
 * The only way bytes get there is an atomic rename after the hash matched, so a truncated
 * or corrupt file cannot satisfy a cache check.
 */
class MediaFileStore(private val root: File) {

    private val mediaDir = File(root, "media")
    private val tmpDir = File(mediaDir, "tmp")

    init {
        mediaDir.mkdirs()
        tmpDir.mkdirs()
    }

    fun finalFile(hash: ContentHash): File = File(mediaDir, hash.hex)
    fun partFile(hash: ContentHash): File = File(tmpDir, "${hash.hex}.part")

    fun exists(hash: ContentHash): Boolean = finalFile(hash).isFile
    fun sizeOf(hash: ContentHash): Long = finalFile(hash).length()
    fun partLength(hash: ContentHash): Long = partFile(hash).let { if (it.isFile) it.length() else 0L }

    fun deletePart(hash: ContentHash) { partFile(hash).delete() }
    fun delete(hash: ContentHash) { finalFile(hash).delete(); deletePart(hash) }

    /**
     * Every complete file currently held, as hashes. Used by startup reconciliation and by
     * garbage collection.
     */
    fun listStoredHashes(): List<ContentHash> =
        mediaDir.listFiles()
            ?.filter { it.isFile }
            ?.mapNotNull { ContentHash.parseOrNull(it.name) }
            .orEmpty()

    fun totalBytes(): Long =
        mediaDir.listFiles()?.filter { it.isFile }?.sumOf { it.length() } ?: 0L

    /**
     * Hashes a completed part file by reading it back.
     *
     * Read back rather than digested during the transfer, because a resumed download only
     * sees the tail — a streaming digest would be computed over the wrong bytes and would
     * either falsely reject a good file or, worse, need to be skipped on resume. A 31 MB
     * re-read costs roughly 200 ms on eMMC, on a background thread, once per creative.
     */
    fun hashOfPart(hash: ContentHash): ContentHash? {
        val part = partFile(hash)
        if (!part.isFile) return null
        return ContentHash.parse(digestHex(part))
    }

    fun hashOfStored(hash: ContentHash): ContentHash? {
        val file = finalFile(hash)
        if (!file.isFile) return null
        return ContentHash.parse(digestHex(file))
    }

    /**
     * Publishes a verified part file into the cache.
     *
     * fsync then atomic rename, in that order. The rename is atomic within a filesystem, so
     * a crash can leave a complete file with no index row — never a half file that looks
     * complete. Startup reconciliation adopts the orphan by re-hashing it; it must never
     * delete it, because deleting means re-downloading, which is the exact failure this
     * whole module exists to prevent.
     */
    fun commit(hash: ContentHash): Boolean {
        val part = partFile(hash)
        if (!part.isFile) return false
        FileOutputStream(part, true).use { it.fd.sync() }
        val target = finalFile(hash)
        target.delete()
        return part.renameTo(target)
    }

    private fun digestHex(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(BUFFER_BYTES)
            while (true) {
                val read = input.read(buffer)
                if (read <= 0) break
                digest.update(buffer, 0, read)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    private companion object {
        const val BUFFER_BYTES = 64 * 1024
    }
}
