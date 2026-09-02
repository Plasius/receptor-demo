package hu.receptor.player.data.network.dto

import kotlinx.serialization.Serializable

@Serializable
data class HardwareDto(
    val androidVersion: String? = null,
    val manufacturer: String? = null,
    val model: String? = null,
    /**
     * Always sent. The server overwrites `Device.playerAppVersion` unconditionally and
     * nulls it when omitted, unlike every other field. See docs/spec-notes.md §14.
     */
    val appVersion: String? = null,
    /**
     * The panel is 3840x2160 mounted portrait on all 25 units, so we report the logical
     * (rotated) dimensions. Master data holds 2160x3840; reporting the raw native values
     * would raise 25 spurious mismatch warnings on day one.
     */
    val screenWidthPx: Int? = null,
    val screenHeightPx: Int? = null,
)

@Serializable
data class RegisterRequest(
    val registrationToken: String,
    val hardware: HardwareDto,
)

@Serializable
data class RegisterResponse(
    val deviceId: String,
    /** Returned exactly once. If this is lost the unit needs a new registration token. */
    val deviceSecret: String,
    val assetId: String,
    val networkId: String,
    val networkName: String,
    val locationName: String? = null,
    val serverTime: String,
)
