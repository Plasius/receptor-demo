package hu.receptor.player.watchdog

import android.content.Context
import android.content.Intent
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import hu.receptor.player.platform.DeviceStorage
import hu.receptor.player.service.PlayerService

/**
 * Layer 3 of the watchdog stack: restarts the service if it has stopped reporting.
 *
 * WorkManager's fifteen-minute floor is far too coarse to *run* anything in this app, which
 * is why the sync loops live in a foreground service. It is well suited to this, though:
 * checking a timestamp every fifteen minutes and starting a service costs nothing.
 *
 * It needs no Google Play Services, which matters — these boxes are very likely AOSP without
 * GMS.
 */
class WatchdogWorker(
    context: Context,
    params: WorkerParameters,
) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        // Must read the same storage the service writes, or it sees a stale timestamp forever.
        val liveness = ServiceLiveness(DeviceStorage.context(applicationContext))
        if (liveness.isStale(System.currentTimeMillis())) {
            // Starting an already-running service is a no-op, so a false positive is
            // harmless — which is why the staleness tolerance can afford to be generous.
            runCatching {
                applicationContext.startForegroundService(
                    Intent(applicationContext, PlayerService::class.java)
                )
            }
        }
        return Result.success()
    }

    companion object {
        const val NAME = "player-watchdog"
        const val INTERVAL_MINUTES = 15L
    }
}
