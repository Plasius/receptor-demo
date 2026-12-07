package hu.receptor.player.data.network.dto

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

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
    /** The screen's sound level right now, 0..100 — including a technician's remote change. */
    val audioPercent: Int? = null,
    /** The last `setVolume` command applied; the server stops re-sending it once echoed. */
    val appliedVolumeRequestId: String? = null,
    /** The backlight right now, 0..100 — including a change made on site. */
    val brightnessPercent: Int? = null,
    /** The last `setBrightness` command applied; the server stops re-sending it once echoed. */
    val appliedBrightnessRequestId: String? = null,
    /** The last `reboot` command carried out — echoed after the unit is back, from storage. */
    val appliedRebootRequestId: String? = null,
    /** When the unit last rebooted itself because it could not reach the server (UTC ISO). */
    val connectivityRebootAt: String? = null,
    /** Anti-theft asset register: sent on the first heartbeat after start and then daily. */
    val hardware: HardwareInfo? = null,
    /** Anti-theft tamper log: resent until the response lists each id in acceptedEventIds. */
    val events: List<TamperEvent>? = null,
)

/** What identifies this box physically, for police or an insurer. Each value optional. */
@Serializable
data class HardwareInfo(
    val wifiMac: String? = null,
    val ethMac: String? = null,
    val model: String? = null,
)

/** One tamper-log entry: `boot`, `shutdown_clean`, `power_loss`, `usb_attached`, `pin_ok`, `pin_failed`, `outage`, `adb_*`. */
@Serializable
data class TamperEvent(
    val id: String,
    val type: String,
    /** UTC ISO instant. */
    val at: String,
    val detail: String? = null,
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
    /**
     * One-off instructions, e.g. a screenshot request. Kept as raw JSON and parsed by
     * [PlayerCommand.parseAll] rather than decoded into a typed list: an unknown command
     * type or a malformed entry must never fail the heartbeat, which is the only channel
     * that reports this unit alive.
     */
    val commands: List<JsonElement> = emptyList(),
    /** Ids of the tamper events the server stored; the player forgets exactly these. */
    val acceptedEventIds: List<String> = emptyList(),
    /**
     * Fingerprint of the update manifest. When it changes, a release or its canary list
     * changed: check for an app update now rather than at the next 6-hour check.
     */
    val updateManifestVersion: String? = null,
)
