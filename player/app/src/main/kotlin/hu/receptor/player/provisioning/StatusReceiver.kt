package hu.receptor.player.provisioning

import android.app.ActivityManager
import android.app.admin.DevicePolicyManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import hu.receptor.player.BuildConfig
import hu.receptor.player.config.PlayerConfigStore
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.platform.DeviceStorage
import hu.receptor.player.platform.EncryptedDeviceSecretStore
import hu.receptor.player.status.PlayerStatus
import hu.receptor.player.feature.sync.RegistrationState

/**
 * Answers "what state is this unit in?" for the fleet script (D48).
 *
 * Read-only, and it never returns the device secret — only whether one exists. The answer
 * is `key=value` lines in the broadcast's result data, so a shell script can check each
 * step of provisioning against the app's own view rather than scraping logs, which roll
 * over and are unreadable on release builds anyway.
 */
class StatusReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_STATUS) return
        val storage = DeviceStorage.context(context)
        val config = PlayerConfigStore(storage)
        val secrets = runCatching { EncryptedDeviceSecretStore(storage, PlayerLog.NoOp) }.getOrNull()
        val dpm = context.getSystemService(DevicePolicyManager::class.java)
        val am = context.getSystemService(ActivityManager::class.java)
        val display = PlayerStatus.display.value
        val active = PlayerStatus.activePlaylistVersion

        val lines = linkedMapOf(
            "version" to "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})",
            "provisioned" to config.isProvisioned,
            "server" to (config.serverUrl ?: ""),
            "registered" to (secrets?.deviceId() != null),
            "assetId" to (secrets?.assetId() ?: ""),
            // "plain" = the keystore is broken on this firmware and the secret is stored
            // unencrypted in app-private storage (see EncryptedDeviceSecretStore).
            // Future loops (D51): count, and whether all their creatives are downloaded.
            "upcomingLoops" to PlayerStatus.upcomingLoops,
            "upcomingReady" to PlayerStatus.upcomingReady,
            "secretStorage" to (if (secrets?.isPlain == true) "plain" else "encrypted"),
            "deviceOwner" to dpm.isDeviceOwnerApp(context.packageName),
            "lockTask" to when (am.lockTaskModeState) {
                ActivityManager.LOCK_TASK_MODE_LOCKED -> "LOCKED"
                ActivityManager.LOCK_TASK_MODE_PINNED -> "PINNED"
                else -> "NONE"
            },
            "heartbeatOk" to display.heartbeatOk,
            "registration" to registrationName(display.registration),
            "playlistLoaded" to (active != null),
            "playlistUpToDate" to (active != null && active == PlayerStatus.serverPlaylistVersion),
            "pinSet" to (config.escapePinHash != null),
            "audioPercent" to (config.audioVolumePercent ?: 0),
            "brightnessPercent" to (runCatching {
                hu.receptor.player.kiosk.BrightnessLevel.percent(
                    android.provider.Settings.System.getInt(context.contentResolver, android.provider.Settings.System.SCREEN_BRIGHTNESS)
                )
            }.getOrNull() ?: -1),
            "pendingPlayLogHours" to PlayerStatus.pendingPlayLogHours,
            "decoder" to (PlayerStatus.decoderSummary ?: ""),
            "lastPlaybackError" to (PlayerStatus.lastPlaybackError ?: ""),
        )
        resultCode = RESULT_OK
        resultData = lines.entries.joinToString("\n") { (k, v) -> "$k=$v" }
    }

    private fun registrationName(state: RegistrationState): String =
        state::class.simpleName ?: state.toString()

    companion object {
        const val ACTION_STATUS = "hu.receptor.player.action.STATUS"
        const val RESULT_OK = 1
    }
}
