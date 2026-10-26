package hu.receptor.player.kiosk

import android.os.SystemClock

/**
 * Whether the PIN maintenance window is open, shared between the Activity that opens it and
 * the service whose one-minute tick brings playout back to the front.
 *
 * Without it that tick pulled the kiosk over whatever the technician had opened — Settings, the
 * stock launcher, a video player — within a minute of unlocking (seen on DEMO-02-2).
 */
object KioskMaintenance {
    @Volatile var openUntilElapsedMs: Long = 0L

    val isOpen: Boolean get() = SystemClock.elapsedRealtime() < openUntilElapsedMs
}
