package hu.receptor.player.data.network.dto

import kotlinx.serialization.Serializable

@Serializable
data class ScreenshotResponse(
    /** When the server considers the image taken. Echoed for the operator's timeline. */
    val capturedAt: String? = null,
)
