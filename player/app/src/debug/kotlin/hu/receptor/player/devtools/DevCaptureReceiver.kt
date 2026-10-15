package hu.receptor.player.devtools

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import hu.receptor.player.screenshot.ScreenCapture
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.io.File

/**
 * Captures the screen exactly as a screenshot command would, and keeps it on the device
 * instead of uploading it. **Debug builds only** — this file lives in `src/debug`.
 *
 * Lets the capture path be checked slot by slot on a bench unit without a Receptor round trip.
 */
class DevCaptureReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION) return
        val pending = goAsync()
        CoroutineScope(Dispatchers.Default).launch {
            try {
                val jpeg = ScreenCapture.source.captureJpeg(540, 960, 85)
                val out = File(context.filesDir, "dev-capture.jpg")
                if (jpeg != null) out.writeBytes(jpeg)
                Log.i(TAG, "Captured ${jpeg?.size ?: 0} B to ${out.path}")
                pending.resultCode = if (jpeg != null) 1 else 0
            } finally {
                pending.finish()
            }
        }
    }

    private companion object {
        const val TAG = "DevCapture"
        const val ACTION = "hu.receptor.player.action.DEV_CAPTURE"
    }
}
