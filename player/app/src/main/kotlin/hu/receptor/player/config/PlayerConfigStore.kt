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
     * Sound level, 1..100, for a screen that plays the creatives' audio (D46). Null — the
     * default — means silent: the kiosk's volume restriction then keeps the panel muted.
     */
    var audioVolumePercent: Int?
        get() = prefs.getInt(KEY_AUDIO, 0).takeIf { it in 1..100 }
        set(value) {
            val v = value?.coerceAtMost(100)
            prefs.edit().apply { if (v == null || v <= 0) remove(KEY_AUDIO) else putInt(KEY_AUDIO, v) }.apply()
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
    }
}
