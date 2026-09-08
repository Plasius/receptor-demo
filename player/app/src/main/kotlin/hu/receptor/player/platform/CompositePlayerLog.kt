package hu.receptor.player.platform

import android.util.Log
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.common.RotatingLog

/**
 * Writes to logcat for live debugging and to a rotating file for everything after that.
 *
 * **Debug lines go to the file too**, which was not the original design. Vendor Android
 * builds routinely strip `Log.d` — a vivo test device dropped it entirely — so the slot
 * renders added specifically for field diagnosis were invisible in logcat *and* absent from
 * the file, which defeated the point of having them at all.
 *
 * The cost is affordable: six slot lines a minute is about 690 KB a day, so three 5 MB files
 * still hold roughly three weeks of history. That is longer than the window in which anyone
 * asks "why did the Alfa screen misbehave?", which is the question the file exists for.
 */
class CompositePlayerLog(private val file: RotatingLog) : PlayerLog {

    override fun d(tag: String, message: String) {
        Log.d(tag, message)
        file.append('D', tag, message)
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
