package hu.receptor.player.feature.sync

import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.model.PlayLogEntry
import hu.receptor.player.core.model.PlayLogStore
import hu.receptor.player.core.time.HourBoundaries
import hu.receptor.player.core.time.WallClock
import hu.receptor.player.data.network.PlayerApiError
import hu.receptor.player.data.network.dto.PlayLogEntryDto
import hu.receptor.player.data.network.dto.PlayLogRequest

/** What one upload pass achieved. */
data class UploadResult(
    val sent: Int = 0,
    val created: Int = 0,
    val updated: Int = 0,
    val rejected: Int = 0,
    val failed: Boolean = false,
    val authRejected: Boolean = false,
    val skipped: Boolean = false,
)

/**
 * Ships completed hours to the server.
 *
 * The endpoint upserts on `(deviceId, slotIndex, hourStart)`, which makes resubmission
 * inherently safe — a device back from a two-day outage can send all 288 buffered hours, and
 * if the response is lost it can send them again without double-counting. That property is
 * what the whole offline story rests on, so nothing here tries to be clever about
 * de-duplication: rows are marked uploaded **only** after a 2xx, and never before.
 *
 * Four server behaviours shape this code, each verified against the running server:
 *
 *  - an **empty `entries` array is a 422**, not a no-op, so a pass with nothing to send must
 *    not make the call at all;
 *  - the array is capped at **2000**, so backlogs are chunked;
 *  - the upsert writes **every field**, so an omitted value nulls the stored one — entries
 *    are always sent complete;
 *  - a schema violation **422s the whole batch**, not the offending entry, which is why a
 *    422 is bisected rather than discarded.
 */
class PlayLogUploader(
    private val apiSource: ApiSource,
    private val store: PlayLogStore,
    private val clock: WallClock,
    private val log: PlayerLog = PlayerLog.NoOp,
) {

    suspend fun uploadPending(): UploadResult {
        val api = apiSource.current() ?: return UploadResult(skipped = true)
        val now = clock.nowMs()
        val openHour = HourBoundaries.hourStartMs(now)

        val batch = store.pendingBefore(openHour, CHUNK_SIZE)
        // An empty array is a 422 on this endpoint, so silence is the only correct request.
        if (batch.isEmpty()) return UploadResult(skipped = true)

        return send(batch, now)
    }

    private suspend fun send(batch: List<PlayLogEntry>, now: Long): UploadResult {
        val api = apiSource.current() ?: return UploadResult(skipped = true)
        val response = api.playLog(PlayLogRequest(batch.map { it.toDto() }))

        return response.fold(
            onSuccess = { body ->
                // Rejections are per entry; the rest of the batch was still stored.
                val rejectedIndices = body.rejected.map { it.index }.toSet()
                val accepted = batch.filterIndexed { i, _ -> i !in rejectedIndices }
                store.markUploaded(accepted, now)

                body.rejected.forEach { rejection ->
                    val row = batch.getOrNull(rejection.index) ?: return@forEach
                    handleRejection(row, rejection.reason, now)
                }

                log.i(
                    TAG,
                    "Play log: ${body.created} created, ${body.updated} updated, " +
                        "${body.rejected.size} rejected",
                )
                UploadResult(
                    sent = batch.size, created = body.created, updated = body.updated,
                    rejected = body.rejected.size,
                )
            },
            onFailure = { error ->
                when (error) {
                    is PlayerApiError.Validation -> bisect(batch, now, error)
                    is PlayerApiError.Unauthorized ->
                        UploadResult(failed = true, authRejected = true)
                    else -> {
                        // Nothing is marked uploaded. The rows stay pending and go again on
                        // the next pass; the upsert makes that free.
                        log.w(TAG, "Play log upload failed: ${error.message}")
                        UploadResult(failed = true)
                    }
                }
            },
        )
    }

    /**
     * Isolates the entry that poisoned a batch.
     *
     * A 422 rejects every entry, including the good ones, so discarding the batch would
     * throw away hours of valid evidence to punish one bad row. Halving until the offender
     * is alone costs a handful of extra requests and preserves everything else.
     *
     * A single entry that still 422s is a client bug by definition — the server's per-entry
     * rejections come back as 200 — so it is marked permanent and logged loudly rather than
     * retried forever.
     */
    private suspend fun bisect(
        batch: List<PlayLogEntry>,
        now: Long,
        error: PlayerApiError.Validation,
    ): UploadResult {
        if (batch.size == 1) {
            val row = batch.single()
            log.e(
                TAG,
                "Play log entry rejected by schema validation — this is a client bug: " +
                    "hour=${HourBoundaries.formatUtc(row.hourStartMs)} slot=${row.slotIndex} " +
                    "issues=${error.issues}",
            )
            store.markRejected(row, SCHEMA_REJECTED, now)
            return UploadResult(sent = 1, rejected = 1, failed = true)
        }

        log.w(TAG, "Batch of ${batch.size} rejected wholesale; bisecting to find the offender")
        val mid = batch.size / 2
        val left = send(batch.take(mid), now)
        val right = send(batch.drop(mid), now)
        return UploadResult(
            sent = left.sent + right.sent,
            created = left.created + right.created,
            updated = left.updated + right.updated,
            rejected = left.rejected + right.rejected,
            failed = left.failed || right.failed,
            authRejected = left.authRejected || right.authRejected,
        )
    }

    private suspend fun handleRejection(row: PlayLogEntry, reason: String, now: Long) {
        when (reason) {
            // The device clock was ahead. It stops being the future on its own, so the row
            // stays pending — but not forever.
            REASON_FUTURE_HOUR -> {
                if (now - row.updatedAtMs > FUTURE_HOUR_GIVE_UP_MS) {
                    log.e(TAG, "Giving up on persistently future-dated hour ${row.hourStartMs}")
                    store.markRejected(row, reason, now)
                }
            }
            // Past the server's 60-day retention: that month is closed and the row can
            // never be accepted.
            REASON_TOO_OLD -> store.markRejected(row, reason, now)
            // The network's slot count shrank under us. Permanent for this row.
            REASON_SLOT_RANGE -> store.markRejected(row, reason, now)
            // Both indicate the client generated something malformed, which unit tests
            // assert cannot happen. If it does, it must be loud rather than silently retried.
            REASON_NOT_ALIGNED, REASON_INVALID_TIMESTAMP -> {
                log.e(TAG, "Client generated an invalid timestamp — reason=$reason row=$row")
                store.markRejected(row, reason, now)
            }
            else -> {
                log.w(TAG, "Unknown rejection reason '$reason'; marking permanent")
                store.markRejected(row, reason, now)
            }
        }
    }

    /** Housekeeping, so neither an outage nor a permanent failure can fill 32 GB. */
    suspend fun prune() {
        val now = clock.nowMs()
        store.prune(
            uploadedBeforeMs = now - UPLOADED_GRACE_MS,
            hardCutoffMs = now - RETENTION_MS,
        )
    }

    suspend fun pendingHours(): Int = store.pendingHourCount()

    private fun PlayLogEntry.toDto() = PlayLogEntryDto(
        hourStart = HourBoundaries.formatUtc(hourStartMs),
        slotIndex = slotIndex,
        campaignId = campaignId,
        mediaAssetId = mediaAssetId,
        // Sent on every entry. The documented example omits it on direct rows; the server
        // accepts it either way, and being explicit costs nothing.
        kind = kind.wire,
        externalRef = externalRef,
        playCount = playCount,
        playedMs = playedMs,
        errorCount = errorCount,
    )

    companion object {
        private const val TAG = "PlayLogUploader"

        /** Well under the server's 2000 cap: smaller requests, smaller blast radius on 422. */
        const val CHUNK_SIZE = 500

        const val REASON_FUTURE_HOUR = "future_hour"
        const val REASON_TOO_OLD = "older_than_retention"
        const val REASON_NOT_ALIGNED = "not_hour_aligned"
        const val REASON_SLOT_RANGE = "slot_index_out_of_range"
        const val REASON_INVALID_TIMESTAMP = "invalid_timestamp"
        const val SCHEMA_REJECTED = "schema_rejected"

        /** Acknowledged rows are kept briefly, so a lost response can be re-sent safely. */
        const val UPLOADED_GRACE_MS = 24 * 60 * 60_000L

        /** Matches the server's own retention; older rows are unusable as evidence. */
        const val RETENTION_MS = 60L * 24 * 60 * 60_000L

        private const val FUTURE_HOUR_GIVE_UP_MS = 24 * 60 * 60_000L
    }
}
