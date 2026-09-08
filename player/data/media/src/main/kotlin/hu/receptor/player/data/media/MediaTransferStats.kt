package hu.receptor.player.data.media

import java.util.concurrent.atomic.AtomicLong

/**
 * How much this device has actually transferred, this calendar month.
 *
 * **Persistent by design.** The app's most expensive possible bug — re-downloading creatives
 * it already holds — is invisible from the server, because every redundant request looks
 * legitimate. This counter is the only place the truth is visible, so a version that reset
 * on every process restart could not answer the one question it exists for: *how much has
 * this box pulled this month, against a 10 GB budget?*
 *
 * Rolls over on the calendar month to match how the budget is stated.
 */
class MediaTransferStats(
    private val store: Store = Store.None,
    private val monthKey: () -> String = { defaultMonthKey() },
) {

    /** Somewhere durable to keep the counters. Implemented over SharedPreferences in :app. */
    interface Store {
        fun load(): Snapshot?
        fun save(snapshot: Snapshot)

        object None : Store {
            override fun load(): Snapshot? = null
            override fun save(snapshot: Snapshot) = Unit
        }
    }

    data class Snapshot(
        val month: String,
        val bytesDownloaded: Long,
        val requestsIssued: Long,
        val cacheHits: Long,
    )

    private val _bytes = AtomicLong(0)
    private val _requests = AtomicLong(0)
    private val _hits = AtomicLong(0)
    @Volatile private var currentMonth: String = monthKey()

    init {
        val saved = store.load()
        if (saved != null && saved.month == currentMonth) {
            _bytes.set(saved.bytesDownloaded)
            _requests.set(saved.requestsIssued)
            _hits.set(saved.cacheHits)
        }
    }

    val bytesDownloaded: Long get() = _bytes.get()
    val requestsIssued: Long get() = _requests.get()
    val cacheHits: Long get() = _hits.get()
    val month: String get() = currentMonth

    fun recordRequest() { rollIfNeeded(); _requests.incrementAndGet(); persist() }
    fun recordBytes(count: Long) { rollIfNeeded(); _bytes.addAndGet(count); persist() }

    /**
     * Persisted like the others.
     *
     * It originally was not, on the reasoning that hits are frequent and nobody bills on
     * them. That was wrong twice over. The volume is trivial — six hits per 300-second poll
     * is about one `apply()` every fifty seconds, and `apply()` is asynchronous anyway. And
     * the consequence was worse than the cost: after any restart the diagnostics panel
     * reported **zero** cache hits while the cache was working perfectly, which reads as
     * "the cache is broken" to whoever is standing in front of the screen.
     *
     * A number that is only ever wrong in the alarming direction is worse than no number.
     */
    fun recordCacheHit() { rollIfNeeded(); _hits.incrementAndGet(); persist() }

    fun reset() {
        _bytes.set(0); _requests.set(0); _hits.set(0)
        persist()
    }

    private fun rollIfNeeded() {
        val now = monthKey()
        if (now != currentMonth) {
            currentMonth = now
            _bytes.set(0); _requests.set(0); _hits.set(0)
        }
    }

    private fun persist() {
        store.save(Snapshot(currentMonth, _bytes.get(), _requests.get(), _hits.get()))
    }

    companion object {
        fun defaultMonthKey(atMs: Long = System.currentTimeMillis()): String {
            val date = java.time.Instant.ofEpochMilli(atMs).atZone(java.time.ZoneOffset.UTC)
            return "%04d-%02d".format(date.year, date.monthValue)
        }
    }
}
