package hu.receptor.player.data.media

import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.model.ContentHash
import hu.receptor.player.core.model.MediaRef
import hu.receptor.player.core.time.WallClock
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.OkHttpClient
import java.io.File

/** The result of making a loop's assets available. */
data class EnsureResult(
    val allAvailable: Boolean,
    val downloaded: Int,
    val cacheHits: Int,
    val failures: List<String>,
    val authRejected: Boolean = false,
) {
    val readyToSwap: Boolean get() = allAvailable
}

/**
 * The only way anything in this app obtains a creative.
 *
 * `ensureAvailable` holds the single download call site in the entire codebase (layer 2 of
 * the four protecting the bandwidth budget), and the mutex it takes also delivers the
 * strictly-serialized downloads the 2.4 GHz link needs — 25 boxes must not each open
 * several parallel transfers through one access point.
 *
 * Nothing here ever blocks playout. The playout engine only reads files that are already
 * VERIFIED; this runs entirely on the sync side.
 */
class MediaRepository(
    private val index: MediaIndex,
    private val files: MediaFileStore,
    private val clock: WallClock,
    private val stats: MediaTransferStats,
    private val log: PlayerLog,
    client: OkHttpClient,
    baseUrl: String,
) {
    private val gate = MediaFetchGate(index)
    private val downloader = MediaDownloader(client, baseUrl, files, gate, stats, log)
    private val mutex = Mutex()

    /** The local file for a creative, or null if it is not fully verified on disk. */
    suspend fun localFile(hash: ContentHash): File? =
        if (index.findVerified(hash) != null && files.exists(hash)) files.finalFile(hash) else null

    /**
     * Downloads whatever the loop needs and does not already have.
     *
     * The order of operations is the requirement: **check local storage first, and skip the
     * request entirely on a hit.** Not a conditional request — a 304 still costs a round
     * trip, and more importantly the *decision* has to be local, so that an unchanged
     * playlist produces no media traffic whatsoever.
     */
    suspend fun ensureAvailable(refs: List<MediaRef>): EnsureResult = mutex.withLock {
        var downloaded = 0
        var hits = 0
        val failures = mutableListOf<String>()
        val now = clock.nowMs()

        // Deduplicate by content hash, not by asset id: the house creative repeats across
        // every unfilled slot, and two asset ids can legitimately share bytes.
        for (ref in refs.distinctBy { it.contentHash.hex }) {
            if (isLocallyAvailable(ref.contentHash)) {
                hits++
                stats.recordCacheHit()
                index.touch(ref.contentHash, now)
                continue
            }

            val existing = index.find(ref.contentHash)
            if (existing?.state == CacheState.UNAVAILABLE &&
                (existing.unavailableUntilMs ?: 0) > now
            ) {
                // A 404 already told us this asset is gone. Do not retry-storm it.
                failures += "${ref.assetId}: unavailable"
                continue
            }

            when (val outcome = downloader.download(ref)) {
                DownloadOutcome.Verified -> {
                    downloaded++
                    index.upsert(record(ref, CacheState.VERIFIED, now))
                }
                DownloadOutcome.Corrupt -> {
                    index.upsert(record(ref, CacheState.CORRUPT, now))
                    failures += "${ref.assetId}: hash mismatch"
                }
                DownloadOutcome.Unavailable -> {
                    index.upsert(
                        record(ref, CacheState.UNAVAILABLE, now)
                            .copy(unavailableUntilMs = now + UNAVAILABLE_BACKOFF_MS)
                    )
                    failures += "${ref.assetId}: 404"
                }
                DownloadOutcome.AuthRejected -> {
                    // Abandon the whole pass; the credential problem is not per-asset.
                    return@withLock EnsureResult(
                        allAvailable = false, downloaded = downloaded, cacheHits = hits,
                        failures = failures + "auth rejected", authRejected = true,
                    )
                }
                is DownloadOutcome.Failed -> failures += "${ref.assetId}: ${outcome.reason}"
            }
        }

        EnsureResult(
            // "All available" is what gates a loop swap. A partially downloaded loop must
            // never reach the screen.
            allAvailable = failures.isEmpty() &&
                refs.all { isLocallyAvailable(it.contentHash) },
            downloaded = downloaded,
            cacheHits = hits,
            failures = failures,
        )
    }

    private suspend fun isLocallyAvailable(hash: ContentHash): Boolean =
        index.findVerified(hash) != null && files.exists(hash)

    private fun record(ref: MediaRef, state: CacheState, now: Long) = CachedMedia(
        contentHash = ref.contentHash,
        lastKnownAssetId = ref.assetId,
        sizeBytes = ref.sizeBytes,
        mimeType = ref.mimeType,
        state = state,
        verifiedAtMs = if (state == CacheState.VERIFIED) now else null,
        lastReferencedAtMs = now,
        firstSeenAtMs = now,
    )

    /**
     * Reconciles index and disk at startup.
     *
     * Deliberately cheap: existence and length only, never a full re-hash of the cache. On
     * slow eMMC, re-hashing every creative at boot is minutes of black screen on a public
     * display.
     *
     * The one case that does cost a hash is an **orphan** — a file with no index row, left
     * by a crash between the atomic rename and the database write. It is adopted by
     * re-hashing, never deleted. Deleting would mean re-downloading, which is precisely the
     * failure this module exists to prevent.
     */
    suspend fun reconcile(): ReconcileResult = mutex.withLock {
        var adopted = 0
        var droppedRows = 0
        val now = clock.nowMs()

        val onDisk = files.listStoredHashes().toSet()
        val indexed = index.all()

        for (row in indexed) {
            val present = row.contentHash in onDisk
            if (row.state == CacheState.VERIFIED && !present) {
                // The row promises bytes the disk does not have. Drop it so the next pass
                // re-downloads rather than handing a missing file to the player.
                index.delete(row.contentHash)
                droppedRows++
            } else if (present && row.state == CacheState.VERIFIED &&
                files.sizeOf(row.contentHash) != row.sizeBytes
            ) {
                index.delete(row.contentHash)
                files.delete(row.contentHash)
                droppedRows++
            }
        }

        val indexedHashes = indexed.map { it.contentHash }.toSet()
        for (hash in onDisk - indexedHashes) {
            val actual = files.hashOfStored(hash)
            if (actual == hash) {
                index.upsert(
                    CachedMedia(
                        contentHash = hash,
                        lastKnownAssetId = "",
                        sizeBytes = files.sizeOf(hash),
                        mimeType = "application/octet-stream",
                        state = CacheState.VERIFIED,
                        verifiedAtMs = now,
                        lastReferencedAtMs = now,
                        firstSeenAtMs = now,
                    )
                )
                adopted++
                log.i(TAG, "Adopted orphan cache file $hash")
            } else {
                // The name claims a hash the bytes do not have — genuinely unusable.
                files.delete(hash)
            }
        }
        ReconcileResult(adopted, droppedRows)
    }

    data class ReconcileResult(val adoptedOrphans: Int, val droppedRows: Int)

    /**
     * Deletes creatives nothing references any more.
     *
     * Retention is generous on purpose. With changes at most twice a month and ~31 MB per
     * creative against roughly 20 GB of usable storage, keeping too much costs nothing while
     * deleting too eagerly costs a re-download — and re-downloads are the expensive
     * direction. Nothing referenced by the active or pending loop is ever a candidate.
     */
    suspend fun collectGarbage(
        keep: Set<ContentHash>,
        retentionMs: Long = DEFAULT_RETENTION_MS,
    ): Int = mutex.withLock {
        val cutoff = clock.nowMs() - retentionMs
        var removed = 0
        for (row in index.all()) {
            if (row.contentHash in keep) continue
            if (row.lastReferencedAtMs >= cutoff) continue
            files.delete(row.contentHash)
            index.delete(row.contentHash)
            removed++
        }
        if (removed > 0) log.i(TAG, "Evicted $removed unreferenced creative(s)")
        removed
    }

    private companion object {
        const val TAG = "MediaRepository"
        const val UNAVAILABLE_BACKOFF_MS = 60 * 60_000L
        const val DEFAULT_RETENTION_MS = 30L * 24 * 60 * 60_000L
    }
}
