package hu.receptor.player.provisioning

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.platform.DeviceStorage

/**
 * Applies Wi-Fi credentials to a unit that is already in service.
 *
 * D34 recorded the gap this closes: a kiosked unit cannot join a network from its own screen,
 * because lock task blocks Settings. So when a site changes its Wi-Fi password, a unit that
 * was provisioned perfectly becomes unreachable — and the provisioning receiver cannot help,
 * since it disables itself after first use precisely so a stray broadcast cannot repoint a
 * live screen at another server.
 *
 * Wi-Fi is different from provisioning in the way that matters: it carries no authority over
 * what the unit plays or which server it trusts. The worst a hostile broadcast can do is move
 * the screen onto a network where it cannot reach Receptor, which is the state it is already
 * in when someone needs this. Exported for the same reason as the others — it has to be
 * usable from a technician's laptop over adb.
 */
class WifiReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == ACTION_FORGET_WIFI) {
            val ssid = intent.getStringExtra(EXTRA_SSID)?.takeIf { it.isNotBlank() }
            if (ssid == null) {
                resultCode = RESULT_INVALID
                return
            }
            val removed = WifiProvisioner(DeviceStorage.context(context), LogcatOnly).forget(ssid)
            // Result data carries the count, so the handback script can verify, not hope.
            resultCode = RESULT_APPLIED
            resultData = removed.toString()
            return
        }
        if (intent.action != ACTION_SET_WIFI) return
        val ssid = intent.getStringExtra(EXTRA_SSID)?.takeIf { it.isNotBlank() }
        if (ssid == null) {
            Log.w(TAG, "Refused: ssid missing")
            resultCode = RESULT_INVALID
            return
        }
        val applied = WifiProvisioner(DeviceStorage.context(context), LogcatOnly)
            .connect(
                ssid,
                intent.getStringExtra(EXTRA_PASSWORD),
                intent.getBooleanExtra(EXTRA_CONNECT, true),
                hidden = intent.getBooleanExtra(EXTRA_HIDDEN, false),
            )
        Log.i(TAG, "Wi-Fi '$ssid': ${if (applied) "accepted" else "REFUSED"}")
        resultCode = if (applied) RESULT_APPLIED else RESULT_REFUSED
    }

    /** The rotating file logger belongs to the service; a receiver may run without it. */
    private object LogcatOnly : PlayerLog {
        override fun d(tag: String, message: String) { Log.d(tag, message) }
        override fun i(tag: String, message: String) { Log.i(tag, message) }
        override fun w(tag: String, message: String, error: Throwable?) { Log.w(tag, message, error) }
        override fun e(tag: String, message: String, error: Throwable?) { Log.e(tag, message, error) }
    }

    companion object {
        private const val TAG = "WifiReceiver"
        const val ACTION_SET_WIFI = "hu.receptor.player.action.SET_WIFI"
        /** Handback: removes a network this app created. `--es ssid <name>`. */
        const val ACTION_FORGET_WIFI = "hu.receptor.player.action.FORGET_WIFI"
        const val EXTRA_SSID = "ssid"
        const val EXTRA_PASSWORD = "password"
        /** `--ez connect false`: save without switching now (see WifiProvisioner.connect). */
        const val EXTRA_CONNECT = "connect"
        /** A network that does not broadcast its name (`--ez hidden true`). */
        const val EXTRA_HIDDEN = "hidden"
        const val RESULT_APPLIED = 1
        const val RESULT_INVALID = 2
        const val RESULT_REFUSED = 3
    }
}
