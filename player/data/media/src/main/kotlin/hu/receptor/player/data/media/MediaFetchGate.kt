package hu.receptor.player.data.media

import hu.receptor.player.core.model.ContentHash

/**
 * Refuses to let a download start for content the cache already holds.
 *
 * This is the third of four layers protecting the bandwidth budget, and the one that turns
 * "structurally enforced" from a claim into something observable:
 *
 *  1. **Module boundary** — `:data:network` has no media endpoint, and the downloader is
 *     `internal` to this module, so no other module can compile a call to it.
 *  2. **Single funnel** — `MediaRepository.ensureAvailable` holds the only download call
 *     site in the codebase.
 *  3. **This gate** — asserts the invariant in *production* code, immediately before the
 *     socket is opened.
 *  4. **Architecture test** — fails the build if a media request path appears elsewhere.
 *
 * Layer 3 matters because layers 1, 2 and 4 all guard the code as it is written today. A
 * refactor that adds a second call site inside this module would slip past them; it will
 * not slip past an exception thrown at the moment of the mistake. Getting this wrong costs
 * roughly 100x the bandwidth budget and is invisible from the server.
 */
internal class MediaFetchGate(private val index: MediaIndex) {

    class CacheBypassException(hash: ContentHash) : IllegalStateException(
        "CACHE BYPASS: attempted to download $hash, which is already VERIFIED in the local " +
            "cache. This is the failure that turns ~450MB/month into ~260GB/month, and it " +
            "is invisible from the server. Check MediaRepository.ensureAvailable."
    )

    suspend fun authorize(hash: ContentHash) {
        if (index.findVerified(hash) != null) throw CacheBypassException(hash)
    }
}
