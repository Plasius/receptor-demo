package hu.receptor.player.playout

import android.app.Presentation
import android.content.Context
import android.os.Bundle
import android.view.Display
import android.view.SurfaceView
import android.view.View
import android.view.WindowManager
import android.widget.ImageView
import hu.receptor.player.R
import hu.receptor.player.feature.playout.info.InfoScreenView

/**
 * Hosts the render planes on an attached signage monitor.
 *
 * Only needed when the Android device has a screen of its own *and* an external display —
 * a phone or tablet driving a monitor. On the fleet's actual hardware this never applies:
 * the 55DM66D has the Android board inside the panel, so that panel is display 0, and an
 * HDMI box likewise outputs to its primary display. In both cases the Activity's own window
 * is already the right place.
 *
 * It matters for testing, though. A phone driving a real 4K monitor exercises the genuine
 * decode and display pipeline, which is the part an emulator cannot reproduce at all.
 */
class PlayoutPresentation(
    context: Context,
    display: Display,
) : Presentation(context, display) {

    lateinit var videoPlane: SurfaceView
        private set
    lateinit var blackPlane: View
        private set
    lateinit var imagePlane: ImageView
        private set
    lateinit var infoPlane: InfoScreenView
        private set

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.playout_planes)

        videoPlane = findViewById(R.id.videoPlane)
        blackPlane = findViewById(R.id.blackPlane)
        imagePlane = findViewById(R.id.imagePlane)
        infoPlane = findViewById(R.id.infoPlane)

        window?.apply {
            // A signage monitor must never sleep, and the presentation window is the one
            // actually displaying content — keeping the Activity awake is not enough.
            addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            setBackgroundDrawableResource(R.color.black)
        }
    }
}
