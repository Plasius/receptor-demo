package hu.receptor.player.provisioning

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import hu.receptor.player.config.PlayerConfigStore
import hu.receptor.player.kiosk.EscapePin
import hu.receptor.player.platform.DeviceStorage

/**
 * Sets or changes the PIN that suspends the kiosk (D42).
 *
 * Exported, like the provisioning receiver and for the same reason: `adb shell am broadcast`
 * runs as the shell UID, and this has to be usable from a technician's laptop. That is an
 * acceptable trust level — anyone who can reach adb on a unit can already replace the app
 * entirely — and it is the only way to give a PIN to a unit that was provisioned before this
 * existed. A unit that still has adb is a unit that is not yet stranded.
 *
 * The result code tells the script what happened; a silent receiver would make a typo look
 * like a working setup, and the next person to find out would be on a ladder.
 */
class EscapePinReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_SET_ESCAPE_PIN) return
        val pin = intent.getStringExtra(EXTRA_PIN).orEmpty()

        val store = PlayerConfigStore(DeviceStorage.context(context))
        if (pin.isBlank()) {
            store.escapePinHash = null
            Log.w(TAG, "Kiosk escape PIN cleared; this unit now has no way back from the front")
            resultCode = RESULT_CLEARED
            return
        }
        if (pin.length !in EscapePin.MIN_LENGTH..EscapePin.MAX_LENGTH || !pin.all { it.isDigit() }) {
            Log.w(TAG, "Refused: PIN must be ${EscapePin.MIN_LENGTH}-${EscapePin.MAX_LENGTH} digits")
            resultCode = RESULT_INVALID
            return
        }
        store.escapePinHash = EscapePin.hash(pin)
        Log.i(TAG, "Kiosk escape PIN set")
        resultCode = RESULT_SET
    }

    companion object {
        private const val TAG = "EscapePin"
        const val ACTION_SET_ESCAPE_PIN = "hu.receptor.player.action.SET_ESCAPE_PIN"
        const val EXTRA_PIN = "pin"
        const val RESULT_SET = 1
        const val RESULT_INVALID = 2
        const val RESULT_CLEARED = 3
    }
}
