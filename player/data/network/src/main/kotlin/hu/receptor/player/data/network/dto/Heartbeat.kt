package hu.receptor.player.data.network.dto

import kotlinx.serialization.Serializable

@Serializable
data class HeartbeatRequest(
    /** The RAW device clock, uncorrected — it is the input to the server's offset maths. */
    val sentAt: String,
    val appVersion: String,
    val playlistVersion: String? = null,
    val uptimeSec: Long,
    val freeStorageBytes: Long,
    /** Accepted and discarded by the server; sent because it is the honest value. */
    val totalStorageBytes: Long,
    val freeMemoryBytes: Long,
    val screenOn: Boolean,
    /** `wifi` | `ethernet` | `cellular`. The fleet is wifi; anything else is a fault. */
    val networkType: String,
    /**
     * Null clears the server's stored error, which is what we want when healthy — unlike
     * every other field, omission here is destructive rather than preserving. Since
     * omission and explicit null produce the same stored state, either encoding is safe.
     * See docs/spec-notes.md §11.
     */
    val lastPlaybackError: String? = null,
    /** Also accepted and discarded server-side. */
    val pendingPlayLogHours: Int,
)

@Serializable
data class HeartbeatResponse(
    val serverTime: String,
    /** `serverTime - sentAt`. Positive means the device clock is BEHIND. Null if we sent no sentAt. */
    val clockOffsetSec: Double? = null,
    val clockDriftWarning: Boolean = false,
    val nextHeartbeatSeconds: Int = 60,
    /**
     * Freshly recomputed server-side. If it differs from ours, fetch the playlist now
     * rather than waiting out nextPollSeconds — that turns 300s of content latency into
     * about 60s at no extra cost.
     */
    val playlistVersion: String? = null,
    /** Reserved; currently always empty. Not wired to anything. */
    val commands: List<String> = emptyList(),
)
