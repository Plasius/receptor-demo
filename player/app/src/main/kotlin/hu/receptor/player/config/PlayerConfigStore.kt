package hu.receptor.player.config

import android.content.Context
import android.content.SharedPreferences

/**
 * Provisioning-time configuration: which server this unit talks to, and the single-use
 * registration token it has not yet redeemed.
 *
 * The device *secret* does not live here — that arrives in Phase 1 and goes into
 * EncryptedSharedPreferences. This store holds only what a technician hands the unit at
 * provisioning time, plus a flag recording that the token has been consumed.
 */
class PlayerConfigStore(context: Context) {

    // The context as given — never applicationContext, which leaves device-protected storage (D39).
    private val prefs: SharedPreferences =
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    var serverUrl: String?
        get() = prefs.getString(KEY_SERVER_URL, null)
        private set(value) = prefs.edit().putString(KEY_SERVER_URL, value).apply()

    /** Null once redeemed; the token is single-use and must not linger. */
    var registrationToken: String?
        get() = prefs.getString(KEY_TOKEN, null)
        private set(value) = prefs.edit().putString(KEY_TOKEN, value).apply()

    val isProvisioned: Boolean get() = serverUrl != null

    /**
     * Accepts provisioning data exactly once. Returns false if this unit is already
     * provisioned — re-provisioning has to go through a deliberate reset, so a stray
     * broadcast cannot repoint a live screen at another server.
     */
    fun acceptProvisioning(serverUrl: String, registrationToken: String): Boolean {
        if (isProvisioned) return false
        prefs.edit()
            .putString(KEY_SERVER_URL, serverUrl.trimEnd('/'))
            .putString(KEY_TOKEN, registrationToken)
            .apply()
        return true
    }

    /**
     * Salted hash of the PIN that suspends the kiosk (D42). Null means no escape hatch on
     * this unit — a deliberate state, not a default: a unit with a guessable fleet-wide PIN
     * standing in a public underpass would be worse than one that needs a factory reset.
     */
    var escapePinHash: String?
        get() = prefs.getString(KEY_ESCAPE_PIN, null)
        set(value) = prefs.edit().putString(KEY_ESCAPE_PIN, value).apply()

    /**
     * Sound level, 1..100, or null for silent (D46). A unit nobody has configured is at
     * [DEFAULT_AUDIO_PERCENT] — silent, by operator decision 2026-10-26; the level is then set
     * per screen from Receptor, over adb or with the remote in the maintenance window, and is
     * stored so it survives updates.
     */
    var audioVolumePercent: Int?
        get() = (if (!prefs.contains(KEY_AUDIO)) DEFAULT_AUDIO_PERCENT else prefs.getInt(KEY_AUDIO, 0))
            .takeIf { it in 1..100 }
        set(value) {
            prefs.edit().putInt(KEY_AUDIO, (value ?: 0).coerceIn(0, 100)).apply()
        }

    /**
     * Backlight level set from Receptor, 10..100, or null if nobody has set one — then the
     * panel keeps the supplier's own level (50%) and the player never touches it.
     */
    var brightnessPercent: Int?
        get() = prefs.getInt(KEY_BRIGHTNESS, 0).takeIf { it in 10..100 }
        set(value) {
            if (value == null) prefs.edit().remove(KEY_BRIGHTNESS).apply()
            else prefs.edit().putInt(KEY_BRIGHTNESS, value.coerceIn(10, 100)).apply()
        }

    /**
     * The last remote `reboot` carried out. Stored before rebooting — synchronously — because
     * the server repeats the command until the unit echoes this id, and a unit that forgot it
     * across the reboot would reboot again on every heartbeat.
     */
    val appliedRebootRequestId: String?
        get() = prefs.getString(KEY_REBOOT_ID, null)

    /** Set when a remote reboot starts; the next start checks for an update early. */
    val updateCheckAfterReboot: Boolean
        get() = prefs.getBoolean(KEY_UPDATE_AFTER_REBOOT, false)

    fun recordRemoteReboot(requestId: String) {
        prefs.edit().putString(KEY_REBOOT_ID, requestId).putBoolean(KEY_UPDATE_AFTER_REBOOT, true).commit()
    }

    fun clearUpdateCheckAfterReboot() {
        prefs.edit().remove(KEY_UPDATE_AFTER_REBOOT).apply()
    }

    /** Wall time of the connection watchdog's last reboot (D53); caps it at one per 3 hours. */
    var connectivityRebootAtMs: Long?
        get() = prefs.getLong(KEY_CONNECTIVITY_REBOOT, 0L).takeIf { it > 0 }
        set(value) {
            prefs.edit().putLong(KEY_CONNECTIVITY_REBOOT, value ?: 0L).commit()
        }

    /**
     * The update-manifest fingerprint the last heartbeat carried. Persisted, so a restart
     * does not count as a change; a real change triggers an immediate update check.
     */
    var lastUpdateManifestVersion: String?
        get() = prefs.getString(KEY_MANIFEST_VERSION, null)
        set(value) = prefs.edit().putString(KEY_MANIFEST_VERSION, value).apply()

    /** Wall time of the last reboot for frozen video (see StallRebootPolicy). */
    var stallRebootAtMs: Long?
        get() = prefs.getLong(KEY_STALL_REBOOT, 0L).takeIf { it > 0 }
        set(value) {
            prefs.edit().putLong(KEY_STALL_REBOOT, value ?: 0L).commit()
        }

    /** Reboots for frozen video so far in this run of stalls (see StallRebootPolicy). */
    var stallRebootStreak: Int
        get() = prefs.getInt(KEY_STALL_STREAK, 0)
        set(value) {
            prefs.edit().putInt(KEY_STALL_STREAK, value).commit()
        }

    fun clearRegistrationToken() {
        prefs.edit().remove(KEY_TOKEN).apply()
    }

    /**
     * Wipes provisioning so the unit can be set up again.
     *
     * Exists for bench work only, and is reachable exclusively from the debug-only
     * DevResetReceiver. In production a provisioned unit genuinely cannot be re-provisioned
     * in place: a device-owner package refuses both `pm clear` and `adb uninstall`, so a
     * factory reset is the only route. See docs/decisions.md, D11.
     */
    fun resetProvisioning() {
        prefs.edit().clear().commit()
    }

    private companion object {
        const val FILE = "player_config"
        const val KEY_SERVER_URL = "serverUrl"
        const val KEY_TOKEN = "registrationToken"
        const val KEY_ESCAPE_PIN = "escapePinHash"
        const val KEY_AUDIO = "audioVolumePercent"
        const val KEY_BRIGHTNESS = "brightnessPercent"
        const val KEY_REBOOT_ID = "appliedRebootRequestId"
        const val KEY_CONNECTIVITY_REBOOT = "connectivityRebootAtMs"
        const val KEY_MANIFEST_VERSION = "lastUpdateManifestVersion"
        const val KEY_STALL_REBOOT = "stallRebootAtMs"
        const val KEY_STALL_STREAK = "stallRebootStreak"
        const val KEY_UPDATE_AFTER_REBOOT = "updateCheckAfterReboot"
        const val DEFAULT_AUDIO_PERCENT = 0
    }
}
