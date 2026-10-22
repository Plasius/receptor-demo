package hu.receptor.player.feature.sync

import hu.receptor.player.data.network.dto.PlaylistResponse
import hu.receptor.player.data.network.PlayerJson
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.model.Loop
import hu.receptor.player.core.model.LoopFingerprint
import hu.receptor.player.data.network.LoopBuilder
import hu.receptor.player.data.network.PlayerApiError

/** What one playlist poll concluded. */
sealed interface PlaylistOutcome {
    /**
     * The cadence the server asked for on this poll, when we got that far.
     *
     * Honoured rather than hardcoded: `nextPollSeconds` is how the backend controls fleet
     * load, and ignoring it would take that lever away.
     */
    val nextPollSeconds: Int? get() = null

    /** Nothing changed. **No media requests were issued.** The common case, by far. */
    data class Unchanged(
        val fingerprint: LoopFingerprint,
        override val nextPollSeconds: Int?,
    ) : PlaylistOutcome

    /** A new loop is fully downloaded, verified, and safe to swap to. */
    data class ReadyToSwap(
        val loop: Loop,
        override val nextPollSeconds: Int?,
        /**
         * The playlist exactly as received, re-encoded. Stored with the loop so a restart
         * rebuilds *everything* the server sent — rotation lists included — rather than the
         * subset the database has columns for.
         */
        val rawJson: String = "",
    ) : PlaylistOutcome
    /** A change was seen but not all assets arrived. The current loop keeps playing. */
    data class DownloadsPending(val loop: Loop, val failures: List<String>) : PlaylistOutcome
    data class Failed(val reason: String, val authRejected: Boolean = false) : PlaylistOutcome
    data object NotProvisioned : PlaylistOutcome
}

/**
 * One playlist poll: fetch, decide whether anything changed, and download what is missing.
 *
 * The ordering here is the bandwidth requirement in code form:
 *
 *  1. Fetch the playlist (about 3 KB — this happens regardless).
 *  2. Compute the **local** fingerprint over the whole body.
 *  3. If it is unchanged, stop. **No media request is issued at all.**
 *  4. Otherwise ask the repository for what is missing, which checks local storage per
 *     content hash before touching the network.
 *
 * Step 2 uses a locally computed fingerprint rather than the server's `playlistVersion`
 * because that version excludes `fallbackMedia`: the house creative can change with no
 * version bump, and gating on the server's value alone would never fetch it. Computing our
 * own costs nothing — the body is already in hand — and the bug it prevents is *discarding*
 * that body when the version happens to match.
 *
 * A new loop is only ever offered for swap once every asset it needs is local and verified.
 * There is no path here that returns a partially downloaded loop.
 */
class PlaylistSync(
    private val apiSource: ApiSource,
    private val mediaSource: MediaSource,
    private val log: PlayerLog,
) {

    suspend fun poll(currentFingerprint: LoopFingerprint?): PlaylistOutcome {
        val api = apiSource.current() ?: return PlaylistOutcome.NotProvisioned
        val media = mediaSource.current() ?: return PlaylistOutcome.NotProvisioned

        val response = api.playlist().fold(
            onSuccess = { it },
            onFailure = { error ->
                return PlaylistOutcome.Failed(
                    error.message ?: "playlist failed",
                    authRejected = error is PlayerApiError.Unauthorized,
                )
            },
        )

        val loop = LoopBuilder.build(response)

        LoopBuilder.geometryAnomaly(loop)?.let {
            // Not fatal: an odd loop still plays, and black is worse. But silent geometry
            // drift would corrupt play counts in a way nobody notices until an invoice is
            // disputed, so it is recorded.
            log.w(TAG, "Playlist geometry anomaly: $it")
        }

        if (loop.fingerprint == currentFingerprint) {
            // The entire point. Nothing below this line runs, so no media traffic occurs.
            return PlaylistOutcome.Unchanged(loop.fingerprint, response.nextPollSeconds)
        }

        log.i(TAG, "Playlist changed: ${loop.playlistVersion} (${loop.fingerprint})")

        val required = loop.requiredMedia()
        val result = media.ensureAvailable(required)

        return when {
            result.authRejected ->
                PlaylistOutcome.Failed("auth rejected during download", authRejected = true)
            result.allAvailable -> {
                log.i(
                    TAG,
                    "Loop ready: ${result.downloaded} downloaded, ${result.cacheHits} already cached",
                )
                PlaylistOutcome.ReadyToSwap(
                    loop, response.nextPollSeconds,
                    rawJson = runCatching {
                        PlayerJson.create().encodeToString(PlaylistResponse.serializer(), response)
                    }.getOrDefault(""),
                )
            }
            else -> {
                // The current loop keeps playing. Retrying on the next poll costs only the
                // assets still missing, because everything already fetched is cached.
                log.w(TAG, "Loop incomplete, keeping current: ${result.failures}")
                PlaylistOutcome.DownloadsPending(loop, result.failures)
            }
        }
    }

    private companion object { const val TAG = "PlaylistSync" }
}
