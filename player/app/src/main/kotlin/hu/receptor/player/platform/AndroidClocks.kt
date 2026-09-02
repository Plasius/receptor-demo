package hu.receptor.player.platform

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import hu.receptor.player.core.time.Cancellable
import hu.receptor.player.core.time.DeadlineScheduler
import hu.receptor.player.core.time.MonotonicClock
import hu.receptor.player.core.time.WallClock

/**
 * The platform half of :core:time. These are the **only** places in the app where Android's
 * clock APIs may be referenced; everything else takes the interfaces, which is what makes a
 * 72-hour scenario runnable in milliseconds.
 */

class SystemWallClock : WallClock {
    override fun nowMs(): Long = System.currentTimeMillis()
}

/**
 * `elapsedRealtime`, deliberately — not `uptimeMillis`, which stops counting in deep sleep,
 * and not the wall clock, which NTP can step underneath a running loop.
 */
class ElapsedRealtimeClock : MonotonicClock {
    override fun elapsedMs(): Long = SystemClock.elapsedRealtime()
}

/**
 * Posts deadlines on the main looper, which is also ExoPlayer's application thread, so a
 * slot swap costs no cross-thread hop.
 *
 * The price is absolute discipline in the callbacks: no disk, no network, no hashing, no
 * database. They may only flip view visibility, call the player, or hand work to a channel.
 */
class HandlerDeadlineScheduler(
    private val handler: Handler = Handler(Looper.getMainLooper()),
) : DeadlineScheduler {

    override fun postAtElapsed(elapsedMs: Long, action: () -> Unit): Cancellable {
        // The elapsed -> uptime translation is recomputed on every post and never cached:
        // elapsedRealtime and uptimeMillis diverge across deep sleep, so a cached delta
        // would silently skew every deadline after the first suspend.
        val delta = elapsedMs - SystemClock.elapsedRealtime()
        val target = SystemClock.uptimeMillis() + delta
        val runnable = Runnable { action() }
        handler.postAtTime(runnable, target)
        return object : Cancellable {
            override fun cancel() = handler.removeCallbacks(runnable)
        }
    }
}
