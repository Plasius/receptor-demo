package hu.receptor.player.feature.sync

/**
 * The self-reported health a heartbeat carries.
 *
 * Android has no usable SNMP or node_exporter equivalent — a sandboxed app cannot inspect
 * the OS the way a Linux agent can — so this is the fleet's entire view of device health.
 * Supplied by :app, which is the only layer that can read the platform.
 */
interface DeviceTelemetryProvider {
    fun uptimeSec(): Long
    fun freeStorageBytes(): Long
    fun totalStorageBytes(): Long
    fun freeMemoryBytes(): Long
    fun screenOn(): Boolean
    /** `wifi` | `ethernet` | `cellular`. The fleet is wifi; anything else is worth noticing. */
    fun networkType(): String
    fun appVersion(): String
}

/** Where the app records what it wants the next heartbeat to say. */
interface PlayerStatusSource {
    /** The loop actually running, or null before the first successful download. */
    fun activePlaylistVersion(): String?
    /** Null when healthy. Sending null clears the server's stored error. */
    fun lastPlaybackError(): String?
    /** Distinct hours buffered but not yet acknowledged. */
    fun pendingPlayLogHours(): Int
    /** The sound level right now, 0..100, or null where the app cannot read it. */
    fun audioPercent(): Int? = null
    /** The last `setVolume` command applied, echoed so the server stops re-sending it. */
    fun appliedVolumeRequestId(): String? = null
    /** The backlight right now, 0..100, or null where the app cannot read it. */
    fun brightnessPercent(): Int? = null
    /** The last `setBrightness` command applied, echoed so the server stops re-sending it. */
    fun appliedBrightnessRequestId(): String? = null
    /** The last `reboot` command carried out; persisted, so it survives the reboot it caused. */
    fun appliedRebootRequestId(): String? = null
    /** Wall time the unit last rebooted itself for lost connectivity, or null. */
    fun connectivityRebootAtMs(): Long? = null
    /** The asset register to send with this heartbeat, or null when it is not due. */
    fun hardwareIfDue(): hu.receptor.player.data.network.dto.HardwareInfo? = null
    /** Tamper events not yet acknowledged by the server, oldest first. */
    fun pendingEvents(): List<hu.receptor.player.data.network.dto.TamperEvent> = emptyList()
    /** The server stored these events, and the hardware block if one was sent. */
    fun onHeartbeatAccepted(acceptedEventIds: List<String>, sentHardware: Boolean) {}
    /** Every answered heartbeat's update-manifest fingerprint, when the server sent one. */
    fun onUpdateManifestVersion(version: String) {}
}
