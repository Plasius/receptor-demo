package hu.receptor.player.platform

import android.util.Log
import hu.receptor.player.core.common.PlayerLog

/**
 * Logcat-backed [PlayerLog].
 *
 * Phase 5 adds a rotating on-device file behind this same interface, because logcat's ring
 * buffer will have discarded whichever incident an operator is asking about on a unit that
 * has been running unattended for six weeks.
 */
class LogcatPlayerLog : PlayerLog {
    override fun d(tag: String, message: String) { Log.d(tag, message) }
    override fun i(tag: String, message: String) { Log.i(tag, message) }
    override fun w(tag: String, message: String, error: Throwable?) { Log.w(tag, message, error) }
    override fun e(tag: String, message: String, error: Throwable?) { Log.e(tag, message, error) }
}
