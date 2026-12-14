package hu.receptor.player.platform

import android.content.Context
import hu.receptor.player.data.media.MediaTransferStats

/**
 * Persists the monthly transfer counters.
 *
 * SharedPreferences rather than Room: this is written on every download chunk boundary and
 * read once, and a database write on that path would be all cost and no benefit. `apply()`
 * keeps it off the calling thread — losing the last few bytes of a counter to an unclean
 * shutdown is immaterial, while blocking a download to record it is not.
 */
class PrefsTransferStatsStore(context: Context) : MediaTransferStats.Store {

    // The context as given — never applicationContext, which leaves device-protected storage (D39).
    private val prefs = context.getSharedPreferences("transfer_stats", Context.MODE_PRIVATE)

    override fun load(): MediaTransferStats.Snapshot? {
        val month = prefs.getString(KEY_MONTH, null) ?: return null
        return MediaTransferStats.Snapshot(
            month = month,
            bytesDownloaded = prefs.getLong(KEY_BYTES, 0),
            requestsIssued = prefs.getLong(KEY_REQUESTS, 0),
            cacheHits = prefs.getLong(KEY_HITS, 0),
        )
    }

    override fun save(snapshot: MediaTransferStats.Snapshot) {
        prefs.edit()
            .putString(KEY_MONTH, snapshot.month)
            .putLong(KEY_BYTES, snapshot.bytesDownloaded)
            .putLong(KEY_REQUESTS, snapshot.requestsIssued)
            .putLong(KEY_HITS, snapshot.cacheHits)
            .apply()
    }

    private companion object {
        const val KEY_MONTH = "month"
        const val KEY_BYTES = "bytes"
        const val KEY_REQUESTS = "requests"
        const val KEY_HITS = "hits"
    }
}
