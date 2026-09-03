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
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import dagger.hilt.android.AndroidEntryPoint
import hu.receptor.player.R
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.model.MediaRef
import hu.receptor.player.core.time.DeadlineScheduler
import hu.receptor.player.core.time.MonotonicClock
import hu.receptor.player.core.time.WallClock
import hu.receptor.player.data.media.MediaFileStore
import hu.receptor.player.diagnostics.DiagnosticsCollector
import hu.receptor.player.di.ServerCorrectedClock
import hu.receptor.player.feature.playout.DecoderProbe
import hu.receptor.player.feature.playout.ExoPlayoutSurface
import hu.receptor.player.feature.playout.PlayoutEngine
import hu.receptor.player.playout.PlayoutController
import hu.receptor.player.status.PlayerStatus
import javax.inject.Inject
import hu.receptor.player.feature.sync.RegistrationState
import hu.receptor.player.service.PlayerService
import kotlinx.coroutines.launch

/**
 * The only Activity. Registered as HOME, so the system starts it at boot and relaunches
 * it whenever the process dies — the backstop behind every watchdog layer.
 *
 * It owns the three render planes and nothing else. Playout logic arrives in Phase 3;
 * until then this is a black screen that proves the kiosk shell holds.
 */
@AndroidEntryPoint
class KioskActivity : AppCompatActivity() {

    private companion object {
        const val TAG = "KioskActivity"
        const val DIAGNOSTICS_TAP_COUNT = 5
        /**
         * Deliberately forgiving. Five unhurried taps by someone standing in front of a
         * mounted totem take longer than they seem to — three seconds turned out to be
         * borderline even for scripted taps — and a gesture nobody can reliably perform is
         * the same as no gesture at all. Five seconds is still far too short for stray
         * touches to accumulate.
         */
        const val DIAGNOSTICS_TAP_WINDOW_MS = 5_000L
        const val DIAGNOSTICS_AUTO_HIDE_MS = 60_000L
    }


    @Inject lateinit var log: PlayerLog
    @Inject lateinit var monotonic: MonotonicClock
    @Inject lateinit var scheduler: DeadlineScheduler
    @Inject @ServerCorrectedClock lateinit var correctedClock: WallClock
    @Inject lateinit var fileStore: MediaFileStore
    @Inject lateinit var diagnostics: DiagnosticsCollector

    private lateinit var kiosk: KioskController
    private var engine: PlayoutEngine? = null

    private lateinit var videoPlane: SurfaceView
    private lateinit var blackPlane: View
    private lateinit var imagePlane: ImageView
    private lateinit var statusText: TextView
    private lateinit var diagnosticsPanel: View
    private lateinit var diagnosticsText: TextView
    private lateinit var diagnosticsTapTarget: View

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
        diagnosticsPanel = findViewById(R.id.diagnosticsPanel)
        diagnosticsText = findViewById(R.id.diagnosticsText)
        diagnosticsTapTarget = findViewById(R.id.diagnosticsTapTarget)
        wireDiagnosticsGesture()

        hideSystemBars()

        kiosk = KioskController(this)

        startForegroundService(Intent(this, PlayerService::class.java))
        observeStatus()
        startPlayout()
    }

    /**
     * Builds the playout engine and follows whichever loop is ready.
     *
     * The engine is created here because the Activity owns the render planes, and destroyed
     * with the Activity — but the *loop* lives in PlayoutController, which outlives it. So a
     * recreated Activity resumes the same content rather than waiting for the next poll.
     */
    private fun startPlayout() {
        // Recorded once and surfaced on the diagnostics screen. Knowing whether a given box
        // advertises HEVC, or only one 4K decoder instance, turns "the video stutters on
        // that screen" from a mystery into a lookup.
        val capabilities = DecoderProbe.probe(log)
        PlayerStatus.decoderSummary = capabilities.summary()
        if (!capabilities.canPlay4k) {
            // Not a reason to fall back to software: a software 4K decode on this SoC runs
            // at a few frames per second and starves everything else.
            log.e(TAG, "No hardware 4K decoder; video slots will show black")
        }

        val surface = ExoPlayoutSurface(
            context = this,
            videoPlane = videoPlane,
            blackPlane = blackPlane,
            imagePlane = imagePlane,
            log = log,
            onDecoderError = { engine?.onDecoderError(it) },
        )

        val playout = PlayoutEngine(
            surface = surface,
            scheduler = scheduler,
            mono = monotonic,
            // Server-corrected: this is what decides which HOUR a play is attributed to.
            wallClock = correctedClock,
            fileFor = ::localFileFor,
            onSlotComplete = { report ->
                // Off the scheduler thread: the deadline path may not touch the database.
                lifecycleScope.launch { PlayoutController.recordSlot(report) }
                PlayerStatus.p99LatenessMs = engine?.p99LatenessMs() ?: 0
            },
            // Held by the process, so an Activity recreation resumes the loop's phase
            // rather than restarting the cycle at slot 0.
            anchors = PlayoutController,
            onAnomaly = { anomaly ->
                log.w(TAG, "Playout anomaly ${anomaly.type}: ${anomaly.detail}")
                PlayerStatus.lastPlaybackError = "${anomaly.type}: ${anomaly.detail}".take(500)
            },
            log = log,
        )
        engine = playout

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                PlayoutController.readyLoop.collect { loop ->
                    if (loop != null) {
                        statusText.visibility = View.GONE
                        playout.setLoop(loop)
                    }
                }
            }
        }
    }

    /**
     * Resolves a creative to a local file, by content hash.
     *
     * Deliberately a filesystem check rather than a database read: this runs on the
     * scheduler thread at a slot boundary, where a Room query would be a correctness bug as
     * much as a performance one.
     */
    /**
     * Five taps in the top-left corner reveal diagnostics; one tap anywhere dismisses them.
     *
     * Hidden because this is a public advertising screen. Reachable without tools because
     * the alternative is a technician up a ladder with a laptop and an ADB cable, and the
     * questions they need answered — is it registered, which loop, how much data — take
     * five seconds to read.
     *
     * The taps must be consecutive and quick, so a stray touch cannot expose it.
     */
    private fun wireDiagnosticsGesture() {
        var taps = 0
        var firstTapAtMs = 0L

        diagnosticsTapTarget.setOnClickListener {
            val now = System.currentTimeMillis()
            if (now - firstTapAtMs > DIAGNOSTICS_TAP_WINDOW_MS) {
                taps = 0
                firstTapAtMs = now
            }
            taps++
            if (taps >= DIAGNOSTICS_TAP_COUNT) {
                taps = 0
                showDiagnostics()
            }
        }
        diagnosticsPanel.setOnClickListener { diagnosticsPanel.visibility = View.GONE }
    }

    private fun showDiagnostics() {
        diagnosticsText.text = diagnostics.report().render()
        diagnosticsPanel.visibility = View.VISIBLE
        // Never leave it up: a technician who walks away must not leave a diagnostics panel
        // on a public screen.
        diagnosticsPanel.postDelayed(
            { diagnosticsPanel.visibility = View.GONE },
            DIAGNOSTICS_AUTO_HIDE_MS,
        )
    }

    private fun localFileFor(ref: MediaRef): java.io.File? =
        fileStore.finalFile(ref.contentHash).takeIf { it.isFile }

    /**
     * Until a loop is downloaded there is nothing to play, so the screen states why.
     *
     * Deliberately shown rather than left black: a technician standing in front of a
     * freshly mounted totem needs to know whether it is waiting for a token or genuinely
     * broken, and a black panel says neither. Once playout starts (Phase 3) this is hidden
     * and the screen shows only content.
     */
    private fun observeStatus() {
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                PlayerStatus.display.collect { render(it) }
            }
        }
    }

    private fun render(display: PlayerStatus.Display) {
        // Once content is playing the screen shows only content.
        if (PlayoutController.readyLoop.value != null) {
            statusText.visibility = View.GONE
            return
        }
        val message = when {
            !display.provisioned -> getString(R.string.status_not_provisioned)
            display.deactivated -> getString(R.string.status_deactivated)
            display.registration is RegistrationState.TokenUnusable ->
                getString(R.string.status_token_unusable)
            display.registration is RegistrationState.AwaitingProvisioning ->
                getString(R.string.status_awaiting_registration)
            display.registration is RegistrationState.Registered && !display.heartbeatOk ->
                getString(R.string.status_no_connection)
            display.registration is RegistrationState.Registered ->
                getString(R.string.status_no_loop)
            else -> getString(R.string.status_awaiting_registration)
        }
        statusText.text = message
        statusText.visibility = View.VISIBLE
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

    override fun onDestroy() {
        // The player is released with the Activity. It is created once per Activity, never
        // per slot: a player per slot is the classic signage leak, and the box eventually
        // runs out of MediaCodec instances.
        engine?.stop()
        engine = null
        super.onDestroy()
    }

    private fun hideSystemBars() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
    }
}
