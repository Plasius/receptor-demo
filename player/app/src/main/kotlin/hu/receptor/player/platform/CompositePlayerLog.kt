package hu.receptor.player.platform

import android.util.Log
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.common.RotatingLog

/**
 * Writes to logcat for live debugging and to a rotating file for everything after that.
 *
 * Debug lines go to logcat only. They are the highest-volume category — six slot renders a
 * minute — and keeping them out of the file is what makes three 5 MB files cover roughly a
 * week rather than a day. Anything at info or above is worth having when someone asks about
 * last Tuesday.
 */
class CompositePlayerLog(private val file: RotatingLog) : PlayerLog {

    override fun d(tag: String, message: String) {
        Log.d(tag, message)
    }

    override fun i(tag: String, message: String) {
        Log.i(tag, message)
        file.append('I', tag, message)
    }

    override fun w(tag: String, message: String, error: Throwable?) {
        Log.w(tag, message, error)
        file.append('W', tag, message, error)
    }

    override fun e(tag: String, message: String, error: Throwable?) {
        Log.e(tag, message, error)
        file.append('E', tag, message, error)
    }
}
