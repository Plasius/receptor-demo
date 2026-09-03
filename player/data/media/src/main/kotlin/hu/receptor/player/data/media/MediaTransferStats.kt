package hu.receptor.player.data.media

import java.util.concurrent.atomic.AtomicLong

/**
 * Running totals for what this device has actually transferred.
 *
 * Surfaced on the diagnostics screen so a bandwidth regression is visible **on the box**,
 * rather than only in a monthly bill. The failure mode this module guards against is
 * invisible from the server — every re-download looks like a legitimate request — so the
 * device has to be able to answer "how much have I pulled this month?" itself.
 */
class MediaTransferStats {

    private val _bytesDownloaded = AtomicLong(0)
    private val _requestsIssued = AtomicLong(0)
    private val _cacheHits = AtomicLong(0)

    val bytesDownloaded: Long get() = _bytesDownloaded.get()
    val requestsIssued: Long get() = _requestsIssued.get()
    val cacheHits: Long get() = _cacheHits.get()

    fun recordRequest() { _requestsIssued.incrementAndGet() }
    fun recordBytes(count: Long) { _bytesDownloaded.addAndGet(count) }
    fun recordCacheHit() { _cacheHits.incrementAndGet() }

    fun reset() {
        _bytesDownloaded.set(0); _requestsIssued.set(0); _cacheHits.set(0)
    }
}
