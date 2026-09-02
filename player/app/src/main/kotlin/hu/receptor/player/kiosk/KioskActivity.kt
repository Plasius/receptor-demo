package hu.receptor.player.kiosk

import android.content.Intent
import android.os.Bundle
import android.view.SurfaceView
import android.view.View
import android.view.WindowManager
import android.widget.ImageView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import dagger.hilt.android.AndroidEntryPoint
import hu.receptor.player.R
import hu.receptor.player.service.PlayerService

/**
 * The only Activity. Registered as HOME, so the system starts it at boot and relaunches
 * it whenever the process dies — the backstop behind every watchdog layer.
 *
 * It owns the three render planes and nothing else. Playout logic arrives in Phase 3;
 * until then this is a black screen that proves the kiosk shell holds.
 */
@AndroidEntryPoint
class KioskActivity : AppCompatActivity() {

    private lateinit var kiosk: KioskController

    private lateinit var videoPlane: SurfaceView
    private lateinit var blackPlane: View
    private lateinit var imagePlane: ImageView
    private lateinit var statusText: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Second, independent layer over STAY_ON_WHILE_PLUGGED_IN.
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setShowWhenLocked(true)
        setTurnScreenOn(true)

        setContentView(R.layout.activity_kiosk)
        videoPlane = findViewById(R.id.videoPlane)
        blackPlane = findViewById(R.id.blackPlane)
        imagePlane = findViewById(R.id.imagePlane)
        statusText = findViewById(R.id.statusText)

        hideSystemBars()

        kiosk = KioskController(this)

        startForegroundService(Intent(this, PlayerService::class.java))
    }

    override fun onResume() {
        super.onResume()
        hideSystemBars()
        kiosk.startLockTask(this)
    }

    /**
     * Under lock task this should never fire, but if a system dialog ever steals focus,
     * take it straight back. A totem showing anything but the loop is a fault.
     */
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideSystemBars()
    }

    /** There is no way out of the kiosk. */
    override fun onBackPressed() = Unit

    private fun hideSystemBars() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
    }
}
