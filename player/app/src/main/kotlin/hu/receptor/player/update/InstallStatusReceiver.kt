package hu.receptor.player.update

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.util.Log
import kotlinx.coroutines.CompletableDeferred
import java.util.concurrent.ConcurrentHashMap

/** Delivers PackageInstaller's verdict on a session to the installer waiting for it. */
class InstallStatusReceiver : BroadcastReceiver() {

    data class Status(val code: Int, val message: String?)

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION) return
        val sessionId = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1)
        val status = Status(
            code = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE),
            message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE),
        )
        Log.i(TAG, "Session $sessionId: status ${status.code} ${status.message.orEmpty()}")
        pending.remove(sessionId)?.complete(status)
    }

    companion object {
        const val ACTION = "hu.receptor.player.action.INSTALL_STATUS"
        private const val TAG = "InstallStatus"
        private val pending = ConcurrentHashMap<Int, CompletableDeferred<Status>>()

        fun expect(sessionId: Int): CompletableDeferred<Status> =
            CompletableDeferred<Status>().also { pending[sessionId] = it }

        fun forget(sessionId: Int) {
            pending.remove(sessionId)
        }
    }
}
