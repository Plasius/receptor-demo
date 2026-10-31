package hu.receptor.player.kiosk

import hu.receptor.player.BuildConfig
import hu.receptor.player.config.PlayerConfigStore
import hu.receptor.player.feature.playout.info.InfoScreenView
import android.widget.Button
import android.view.ViewGroup
import android.view.KeyEvent
import android.view.KeyCharacterMap
import android.view.InputDevice
import android.os.SystemClock
import android.os.Looper
import android.os.Handler
import android.hardware.input.InputManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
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
import hu.receptor.player.playout.DisplayRouter
import hu.receptor.player.playout.PlayoutController
import hu.receptor.player.screenshot.ScreenCapture
import hu.receptor.player.screenshot.SurfaceScreenCapturer
import hu.receptor.player.playout.PlayoutPresentation
import hu.receptor.player.status.PlayerStatus
import hu.receptor.player.watchdog.StallRebootPolicy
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
        // Sent by AudioService on every stream volume change; not in the public SDK.
        const val VOLUME_CHANGED_ACTION = "android.media.VOLUME_CHANGED_ACTION"
        const val EXTRA_VOLUME_STREAM_TYPE = "android.media.EXTRA_VOLUME_STREAM_TYPE"
        val VOLUME_KEYS = setOf(
            KeyEvent.KEYCODE_VOLUME_UP, KeyEvent.KEYCODE_VOLUME_DOWN, KeyEvent.KEYCODE_VOLUME_MUTE,
        )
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

        /** Long enough to answer an adb prompt or change a setting; short enough to forget. */
        const val KIOSK_SUSPEND_MS = 5 * 60_000L
        const val ESCAPE_PROMPT_TIMEOUT_MS = 60_000L
        const val SHORT_MESSAGE_MS = 6_000L
    }


    @Inject lateinit var log: PlayerLog
    @Inject lateinit var monotonic: MonotonicClock
    @Inject lateinit var scheduler: DeadlineScheduler
    @Inject @ServerCorrectedClock lateinit var correctedClock: WallClock
    @Inject lateinit var fileStore: MediaFileStore
    @Inject lateinit var diagnostics: DiagnosticsCollector
    @Inject lateinit var config: PlayerConfigStore

    private lateinit var kiosk: KioskController
    private var engine: PlayoutEngine? = null
    private var presentation: PlayoutPresentation? = null
    private var router: DisplayRouter? = null
    private var decoderCapabilities: hu.receptor.player.feature.playout.DecoderCapabilities? = null
    private var loopCollector: kotlinx.coroutines.Job? = null

    private lateinit var videoPlane: SurfaceView
    private lateinit var blackPlane: View
    private lateinit var imagePlane: ImageView
    private lateinit var infoPlane: InfoScreenView
    /** Whichever info plane is on the screen showing content: ours, or an external display's. */
    private var currentInfoPlane: InfoScreenView? = null
    private var currentSurface: ExoPlayoutSurface? = null
    private lateinit var statusText: TextView
    private lateinit var diagnosticsPanel: View
    private lateinit var diagnosticsText: TextView
    private lateinit var diagnosticsTapTarget: View
    private lateinit var escapePanel: View
    private lateinit var escapeDigits: TextView
    private lateinit var escapeHint: TextView
    private lateinit var escapeKeypad: ViewGroup
    private lateinit var maintenanceBanner: TextView

    private val entered = StringBuilder()
    private var failedEscapeAttempts = 0
    private var escapeLockedUntilMs = 0L
    private var kioskSuspendedUntilMs = 0L
    private val escapeHandler = Handler(Looper.getMainLooper())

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
        infoPlane = findViewById(R.id.infoPlane)
        statusText = findViewById(R.id.statusText)
        diagnosticsPanel = findViewById(R.id.diagnosticsPanel)
        diagnosticsText = findViewById(R.id.diagnosticsText)
        diagnosticsTapTarget = findViewById(R.id.diagnosticsTapTarget)
        wireDiagnosticsGesture()
        escapePanel = findViewById(R.id.escapePanel)
        escapeDigits = findViewById(R.id.escapeDigits)
        escapeHint = findViewById(R.id.escapeHint)
        escapeKeypad = findViewById(R.id.escapeKeypad)
        maintenanceBanner = findViewById(R.id.maintenanceBanner)
        wireEscapeHatch()

        hideSystemBars()

        kiosk = KioskController(this)

        startForegroundService(Intent(this, PlayerService::class.java))
        observeStatus()
        observeInfoFeed()
        observeAudio()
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
        decoderCapabilities = capabilities
        PlayerStatus.decoderSummary = capabilities.summary()

        // An attached signage monitor wins over the device's own screen. On the real fleet
        // there is no choice to make, so this is inert there.
        router = DisplayRouter(this, log) { display -> routePlayoutTo(display) }.also { it.start() }
    }

    /**
     * (Re)builds the playout engine against whichever screen should be showing content.
     *
     * The engine is rebuilt rather than re-pointed because the render planes belong to a
     * window, and a Presentation is a different window. Loop *phase* survives regardless —
     * PlayoutController holds the anchor — so unplugging and reseating a cable resumes at
     * the slot that is due rather than restarting the cycle.
     */
    /** A TextureView in the SurfaceView's place, same size and z-order; reused on re-route. */
    private fun textureVideoPlane(): android.view.TextureView {
        val parent = videoPlane.parent as ViewGroup
        (0 until parent.childCount).map(parent::getChildAt)
            .firstOrNull { it is android.view.TextureView }
            ?.let { return it as android.view.TextureView }
        val texture = android.view.TextureView(this)
        parent.addView(texture, parent.indexOfChild(videoPlane) + 1, videoPlane.layoutParams)
        videoPlane.visibility = View.GONE
        log.i(TAG, "Video renders through a TextureView")
        return texture
    }

    private fun routePlayoutTo(display: android.view.Display?) {
        engine?.stop()
        engine = null
        presentation?.dismiss()
        presentation = null

        val planes: Triple<SurfaceView, View, ImageView> = if (display != null) {
            val shown = PlayoutPresentation(this, display).also {
                it.show()
                presentation = it
            }
            statusText.text = getString(R.string.status_external_display)
            statusText.visibility = View.VISIBLE
            Triple(shown.videoPlane, shown.blackPlane, shown.imagePlane)
        } else {
            statusText.visibility = View.GONE
            Triple(videoPlane, blackPlane, imagePlane)
        }

        val info = presentation?.infoPlane ?: infoPlane
        info.clock = correctedClock::nowMs
        info.feed = PlayoutController.infoFeed.value
        currentInfoPlane = info

        // Video through a TextureView unless the build opts out (D50). External displays keep
        // their SurfaceView: that path is untested on the GPU route.
        val videoTexture = if (BuildConfig.VIDEO_TEXTURE_VIEW && display == null) textureVideoPlane() else null

        // What a screenshot command captures: the video layer plus whatever is drawn above
        // it on the screen actually showing content.
        ScreenCapture.current = SurfaceScreenCapturer(
            videoPlane = planes.first,
            videoTexture = videoTexture,
            // Every plane that can sit above the video, bottom to top. The info plane was missing
            // here — added after screenshots were — so an info slot captured whatever lay behind it.
            overlays = listOf(planes.second, planes.third, info, statusText, diagnosticsPanel),
            opaque = listOf(planes.second, planes.third, info),
            log = log,
        )


        val surface = ExoPlayoutSurface(
            context = this,
            videoPlane = planes.first,
            videoTexture = videoTexture,
            blackPlane = planes.second,
            imagePlane = planes.third,
            log = log,
            onDecoderError = { engine?.onDecoderError(it) },
            infoPlane = info,
        )
        currentSurface = surface
        surface.setVolume(if (PlayoutController.audible.value) 1f else 0f)

        val playout = PlayoutEngine(
            surface = surface,
            scheduler = scheduler,
            mono = monotonic,
            // Server-corrected: this is what decides which HOUR a play is attributed to.
            wallClock = correctedClock,
            fileFor = ::localFileFor,
            // A memory lookup: the service parsed these off the main thread after download.
            infoConfigFor = { ref -> PlayoutController.infoConfigs.resultFor(ref, ::localFileFor) },
            onSlotComplete = { report ->
                // Off the scheduler thread: the deadline path may not touch the database.
                lifecycleScope.launch { PlayoutController.recordSlot(report) }
                PlayerStatus.p99LatenessMs = engine?.p99LatenessMs() ?: 0
            },
            onAnomaly = { anomaly ->
                log.w(TAG, "Playout anomaly ${anomaly.type}: ${anomaly.detail}")
                PlayerStatus.lastPlaybackError = "${anomaly.type}: ${anomaly.detail}".take(500)
            },
            onPersistentStall = ::rebootForStalledVideo,
            log = log,
        )
        engine = playout

        // Resume immediately if a loop is already available, rather than waiting for the
        // flow to emit again — on a display change there may be no new emission at all.
        PlayoutController.readyLoop.value?.let { playout.setLoop(it) }

        // A rebuilt engine must not leave the old one listening: it would restart on a released
        // player at the next new loop.
        loopCollector?.cancel()
        loopCollector = lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                PlayoutController.readyLoop.collect { loop ->
                    if (loop != null) {
                        if (presentation == null) statusText.visibility = View.GONE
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

    /** Sound follows the per-screen setting live; silent unless configured (D46). */
    private fun observeAudio() {
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                PlayoutController.audible.collect { currentSurface?.setVolume(if (it) 1f else 0f) }
            }
        }
    }

    /** Keeps the visible info plane on the latest feed; it redraws itself on change. */
    private fun observeInfoFeed() {
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                PlayoutController.infoFeed.collect { currentInfoPlane?.feed = it }
            }
        }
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
        // While playing to an external monitor, this screen stays a status readout.
        if (presentation != null) return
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
        if (!isUnderMaintenance) hideSystemBars()
        // Not while the hatch is open: re-locking here would slam the door on the technician
        // the moment they came back from Settings, which is exactly when they need it open.
        if (SystemClock.elapsedRealtime() >= kioskSuspendedUntilMs) kiosk.startLockTask(this)
    }

    /**
     * Brought forward again — by the device-admin receiver the moment ownership is granted,
     * or by the service. singleInstance means no fresh resume, so lock task is entered here.
     */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (!isUnderMaintenance) {
            hideSystemBars()
            kiosk.startLockTask(this)
        }
    }

    // ---- escape hatch (D42) ------------------------------------------------------------

    /**
     * The way back in from the front of a screen.
     *
     * A kiosked unit can strand itself: lock task refuses to show the "Allow USB debugging"
     * screen, so a unit that loses its adb authorization cannot be reached over USB, and
     * releasing the kiosk needs adb. On a totem that means a site visit and a factory reset.
     *
     * Most of the fleet has no touchscreen, so the trigger is a keyboard: plug one in, or
     * press a key on one already attached. Units that do have touch keep the same hidden
     * corner the diagnostics panel uses, held down rather than tapped.
     */
    private fun wireEscapeHatch() {
        keypadButtons(escapeKeypad).forEach { key ->
            key.setOnClickListener { onEscapeKey(key.text.toString()) }
        }
        diagnosticsTapTarget.setOnLongClickListener {
            showEscapePrompt("long press")
            true
        }
        runCatching {
            getSystemService(InputManager::class.java)
                ?.registerInputDeviceListener(inputDeviceListener, escapeHandler)
        }
    }

    /** The keys sit in rows so they can share the width; the wiring walks the whole tree. */
    private fun keypadButtons(group: ViewGroup): List<Button> =
        (0 until group.childCount).flatMap { i ->
            when (val child = group.getChildAt(i)) {
                is Button -> listOf(child)
                is ViewGroup -> keypadButtons(child)
                else -> emptyList()
            }
        }

    private val inputDeviceListener = object : InputManager.InputDeviceListener {
        override fun onInputDeviceAdded(deviceId: Int) {
            val device = InputDevice.getDevice(deviceId) ?: return
            // Keyboard, numeric keypad, remote or mouse — anything a technician can plug in
            // and use. A mouse cannot type, but it can click the on-screen keypad.
            val usable = device.sources and
                (InputDevice.SOURCE_KEYBOARD or InputDevice.SOURCE_MOUSE or InputDevice.SOURCE_DPAD) != 0
            if (!device.isVirtual && usable) showEscapePrompt("input device attached")
        }

        override fun onInputDeviceRemoved(deviceId: Int) = Unit
        override fun onInputDeviceChanged(deviceId: Int) = Unit
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        // Volume keys — remote or panel — only work in the maintenance window; what is left
        // there is kept for good (KioskController.keepMaintenanceVolume).
        if (event.keyCode in VOLUME_KEYS) {
            if (!isUnderMaintenance) return true
            volumeChangedInWindow = true
        }
        if (event.action != KeyEvent.ACTION_DOWN) return super.dispatchKeyEvent(event)

        // Once the prompt is open, any key is accepted — including an injected one, which is
        // how this path is tested at all, since adb's keys come from a virtual device. That
        // costs nothing: injecting keys needs INJECT_EVENTS, which only the shell holds, and
        // a unit whose shell is reachable has no need of this hatch.
        if (escapePanel.visibility == View.VISIBLE) {
            handleEscapeKey(event)
            return true
        }
        // Opening it still takes real hardware: a keyboard already attached when the
        // Activity started raises no "device added" event, so a keypress opens the prompt.
        val physical = event.deviceId != KeyCharacterMap.VIRTUAL_KEYBOARD && event.device?.isVirtual != true
        if (physical && (event.isPrintingKey || event.keyCode == KeyEvent.KEYCODE_ENTER)) {
            showEscapePrompt("key press")
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    private fun handleEscapeKey(event: KeyEvent) {
        // Which key, from which device — never which digit: a PIN typed into a log is a PIN
        // anyone with adb can read. Enough to tell whether keys arrive at all, and from where.
        val name = if (event.keyCode in KeyEvent.KEYCODE_0..KeyEvent.KEYCODE_9 ||
            event.keyCode in KeyEvent.KEYCODE_NUMPAD_0..KeyEvent.KEYCODE_NUMPAD_9) "digit"
            else KeyEvent.keyCodeToString(event.keyCode)
        log.d(TAG, "Escape prompt key: $name (device ${event.deviceId}, ${entered.length} entered)")
        when (event.keyCode) {
            in KeyEvent.KEYCODE_0..KeyEvent.KEYCODE_9 ->
                onEscapeKey((event.keyCode - KeyEvent.KEYCODE_0).toString())
            in KeyEvent.KEYCODE_NUMPAD_0..KeyEvent.KEYCODE_NUMPAD_9 ->
                onEscapeKey((event.keyCode - KeyEvent.KEYCODE_NUMPAD_0).toString())
            KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> onEscapeKey(getString(R.string.key_ok))
            KeyEvent.KEYCODE_DEL, KeyEvent.KEYCODE_CLEAR -> onEscapeKey(getString(R.string.key_clear))
            KeyEvent.KEYCODE_ESCAPE, KeyEvent.KEYCODE_BACK -> hideEscapePrompt()
        }
    }

    private fun onEscapeKey(key: String) {
        when (key) {
            getString(R.string.key_ok) -> submitEscapePin()
            getString(R.string.key_clear) -> showEntry(clear = true)
            else -> if (key.length == 1 && key[0].isDigit() && entered.length < EscapePin.MAX_LENGTH) {
                entered.append(key)
                showEntry()
            }
        }
        // Any key restarts the clock: a prompt left open on a public screen closes itself.
        escapeHandler.removeCallbacks(hidePromptRunnable)
        escapeHandler.postDelayed(hidePromptRunnable, ESCAPE_PROMPT_TIMEOUT_MS)
    }

    private fun showEscapePrompt(trigger: String) {
        if (escapePanel.visibility == View.VISIBLE) return
        if (config.escapePinHash == null) {
            // Nothing to type. Said plainly, because the alternative is a technician trying
            // PINs at a screen that was never going to open.
            log.w(TAG, "Kiosk escape requested ($trigger) but no PIN is set on this unit")
            escapeHint.setText(R.string.escape_disabled)
            escapePanel.visibility = View.VISIBLE
            escapeKeypad.visibility = View.GONE
            escapeHandler.postDelayed(hidePromptRunnable, SHORT_MESSAGE_MS)
            return
        }
        log.i(TAG, "Kiosk escape prompt shown ($trigger)")
        escapeKeypad.visibility = View.VISIBLE
        escapeHint.setText(R.string.escape_prompt)
        showEntry(clear = true)
        escapePanel.visibility = View.VISIBLE
        escapeHandler.postDelayed(hidePromptRunnable, ESCAPE_PROMPT_TIMEOUT_MS)
    }

    private fun hideEscapePrompt() {
        escapeHandler.removeCallbacks(hidePromptRunnable)
        escapePanel.visibility = View.GONE
        showEntry(clear = true)
    }

    private val hidePromptRunnable = Runnable { hideEscapePrompt() }

    private fun showEntry(clear: Boolean = false) {
        if (clear) entered.setLength(0)
        escapeDigits.text = "•".repeat(entered.length)
    }

    /**
     * About a minute of frozen video despite a decoder reset after every slot: the codec
     * service is wedged and only a device reboot clears it. Rationed by [StallRebootPolicy],
     * never while a technician has the kiosk open.
     */
    private fun rebootForStalledVideo() {
        if (KioskMaintenance.isOpen) return
        val now = System.currentTimeMillis()
        val last = config.stallRebootAtMs
        val streak = config.stallRebootStreak
        if (!StallRebootPolicy.allows(now, last, streak)) {
            log.w(TAG, "Video still stalled; too soon after the last reboot (streak $streak)")
            return
        }
        config.stallRebootStreak = StallRebootPolicy.nextStreak(now, last, streak)
        config.stallRebootAtMs = now
        hu.receptor.player.watchdog.ScheduledRestart(this, log)
            .rebootDevice("Video frozen for about a minute despite decoder resets; rebooting")
    }

    private fun submitEscapePin() {
        val pin = entered.toString()
        log.d(TAG, "Escape PIN submitted (${pin.length} digits)")
        showEntry(clear = true)

        val waitMs = escapeLockedUntilMs - SystemClock.elapsedRealtime()
        if (waitMs > 0) {
            escapeHint.text = getString(R.string.escape_locked, (waitMs / 1000).toInt())
            return
        }
        if (EscapePin.matches(pin, config.escapePinHash)) {
            hu.receptor.player.security.TamperLog(this).record("pin_ok")
            failedEscapeAttempts = 0
            suspendKiosk()
            return
        }
        failedEscapeAttempts++
        hu.receptor.player.security.TamperLog(this).record("pin_failed", detail = "attempt $failedEscapeAttempts")
        val lockoutMs = EscapePin.lockoutMs(failedEscapeAttempts)
        escapeLockedUntilMs = SystemClock.elapsedRealtime() + lockoutMs
        log.w(TAG, "Kiosk escape: wrong PIN (attempt $failedEscapeAttempts)")
        escapeHint.text =
            if (lockoutMs > 0) getString(R.string.escape_locked, (lockoutMs / 1000).toInt())
            else getString(R.string.escape_wrong)
    }

    /**
     * Opens the door for a few minutes, then closes it again by itself.
     *
     * Device ownership is kept: this is a maintenance window, not a decommissioning, and a
     * technician who walks away mid-job must not leave a public screen unlocked. Releasing
     * ownership for good is still the deliberate, scripted route (kilepes.sh).
     */
    private fun suspendKiosk() {
        hideEscapePrompt()
        kioskSuspendedUntilMs = SystemClock.elapsedRealtime() + KIOSK_SUSPEND_MS
        KioskMaintenance.openUntilElapsedMs = kioskSuspendedUntilMs
        kiosk.suspendLockTask(this)
        // Lock task alone leaves the technician stuck here: this app is the launcher and the
        // vendor's is hidden, so Home comes straight back. Give them somewhere to go.
        kiosk.openForMaintenance()
        showSystemBars()
        log.w(TAG, "Kiosk suspended for ${KIOSK_SUSPEND_MS / 60_000} min by PIN")
        // A corner label, not a banner across the creative: the screen is still showing paid
        // advertising, and an unlocked unit should not announce itself to the whole street.
        maintenanceBanner.text = getString(R.string.maintenance_banner, (KIOSK_SUSPEND_MS / 60_000).toInt())
        maintenanceBanner.visibility = View.VISIBLE
        escapeHandler.removeCallbacks(relockRunnable)
        escapeHandler.postDelayed(relockRunnable, KIOSK_SUSPEND_MS)
        volumeChangedInWindow = false
        watchMaintenanceVolume()
    }

    /**
     * Saves a volume change the moment it happens in the maintenance window — remote, panel
     * buttons or the Settings slider alike — so a power cut or restart before the window
     * closes cannot lose it. The save at re-lock stays as the backstop.
     *
     * VOLUME_CHANGED_ACTION is not public API, but every Android version we run on sends it,
     * and the worst case if one did not is the old behaviour: saved at re-lock.
     */
    private var volumeWatcher: BroadcastReceiver? = null

    /**
     * Whether the volume actually moved during this window. The re-lock save is only a
     * backstop for a change the watcher missed: saving whatever the stream reads would undo a
     * level set some other way meanwhile — e.g. silenced over adb or from Receptor while the
     * window was open, with the stream still at its old step behind the mute.
     */
    private var volumeChangedInWindow = false

    private fun watchMaintenanceVolume() {
        if (volumeWatcher != null) return
        val watcher = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                val stream = intent.getIntExtra(EXTRA_VOLUME_STREAM_TYPE, -1)
                if (stream == android.media.AudioManager.STREAM_MUSIC && isUnderMaintenance) {
                    volumeChangedInWindow = true
                    kiosk.keepMaintenanceVolume()
                }
            }
        }
        runCatching {
            androidx.core.content.ContextCompat.registerReceiver(
                this, watcher, IntentFilter(VOLUME_CHANGED_ACTION),
                androidx.core.content.ContextCompat.RECEIVER_EXPORTED,
            )
            volumeWatcher = watcher
        }.onFailure { log.w(TAG, "Could not watch volume changes", it) }
    }

    private fun stopWatchingVolume() {
        volumeWatcher?.let { runCatching { unregisterReceiver(it) } }
        volumeWatcher = null
    }

    private val relockRunnable = Runnable {
        kioskSuspendedUntilMs = 0
        KioskMaintenance.openUntilElapsedMs = kioskSuspendedUntilMs
        maintenanceBanner.visibility = View.GONE
        if (volumeChangedInWindow) kiosk.keepMaintenanceVolume()
        volumeChangedInWindow = false
        stopWatchingVolume()
        // Hides the vendor launcher and restores the HOME preference along with everything
        // else, so the unit returns to exactly the state it was provisioned into.
        kiosk.applyPolicies()
        hideSystemBars()
        kiosk.startLockTask(this)
        // Settings in front of the kiosk can take the video surface away, and DEMO-09-1 froze
        // twice with the window open (2026-10-30/31). A new player costs a moment's black.
        routePlayoutTo(router?.target)
        log.i(TAG, "Kiosk re-locked after the maintenance window; player rebuilt")
    }

    private val isUnderMaintenance: Boolean
        get() = SystemClock.elapsedRealtime() < kioskSuspendedUntilMs

    /**
     * Under lock task this should never fire, but if a system dialog ever steals focus,
     * take it straight back. A totem showing anything but the loop is a fault.
     */
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && !isUnderMaintenance) hideSystemBars()
    }

    /** There is no way out of the kiosk. */
    override fun onBackPressed() = Unit

    override fun onDestroy() {
        escapeHandler.removeCallbacksAndMessages(null)
        stopWatchingVolume()
        runCatching {
            getSystemService(InputManager::class.java)?.unregisterInputDeviceListener(inputDeviceListener)
        }
        ScreenCapture.current = null
        // The player is released with the Activity. It is created once per Activity, never
        // per slot: a player per slot is the classic signage leak, and the box eventually
        // runs out of MediaCodec instances.
        router?.stop()
        router = null
        engine?.stop()
        engine = null
        presentation?.dismiss()
        presentation = null
        super.onDestroy()
    }

    /** The counterpart for the maintenance window: a technician needs the navigation bar. */
    private fun showSystemBars() {
        WindowCompat.setDecorFitsSystemWindows(window, true)
        WindowInsetsControllerCompat(window, window.decorView)
            .show(WindowInsetsCompat.Type.systemBars())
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
