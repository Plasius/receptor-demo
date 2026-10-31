package hu.receptor.player.status

import hu.receptor.player.feature.sync.RegistrationState
import hu.receptor.player.feature.sync.SyncCoordinator
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.StateFlow as KStateFlow
import kotlinx.coroutines.launch

/**
 * A single place the service writes and the Activity reads.
 *
 * Process-scoped rather than injected because the Activity and the service are separate
 * entry points into the same process, and the Activity can be recreated (or arrive before
 * the service) without either needing a binding to the other.
 */
object PlayerStatus {

    private val _display = MutableStateFlow(Display())
    val display: StateFlow<Display> = _display.asStateFlow()

    data class Display(
        val provisioned: Boolean = true,
        val registration: RegistrationState = RegistrationState.AwaitingProvisioning,
        val deactivated: Boolean = false,
        val clockDriftWarning: Boolean = false,
        val lastError: String? = null,
        val heartbeatOk: Boolean = false,
    )

    /** Filled in by Phase 3 once a loop is actually running. */
    @Volatile var activePlaylistVersion: String? = null
    /** Null when healthy; sending null clears the server's stored error. */
    @Volatile var lastPlaybackError: String? = null
        set(value) {
            field = value
            lastPlaybackErrorAtMs = System.currentTimeMillis()
        }
    @Volatile private var lastPlaybackErrorAtMs: Long = 0

    /**
     * Forgets the error after [cleanMs] without a new one, so the field means "failing now". It
     * used to stay until the next restart, which misread as a live fault. The play log keeps every
     * failed play regardless.
     */
    fun clearPlaybackErrorAfter(cleanMs: Long, nowMs: Long = System.currentTimeMillis()) {
        if (lastPlaybackError != null && nowMs - lastPlaybackErrorAtMs >= cleanMs) lastPlaybackError = null
    }

    /** Filled in by Phase 4. */
    @Volatile var pendingPlayLogHours: Int = 0
    @Volatile var upcomingLoops: Int = 0
    @Volatile var upcomingReady: Boolean = true

    /** What this box's decoders can actually do. Belongs in the fleet record. */
    @Volatile var decoderSummary: String? = null

    /** Human-readable id from master data, e.g. VBX-NYUG-01. */
    @Volatile var assetId: String? = null

    /** The loop the SERVER believes we should be on; differs while a download is pending. */
    @Volatile var serverPlaylistVersion: String? = null

    @Volatile var clockOffsetMs: Long = 0

    /** Wall time of the last heartbeat the server answered; null since start if none has. */
    @Volatile var lastHeartbeatAtMs: Long? = null

    /** Slot-boundary lateness. Sustained growth is the earliest sign a box is struggling. */
    @Volatile var p99LatenessMs: Long = 0

    fun setUnprovisioned() {
        _display.value = Display(provisioned = false)
    }

    fun observe(state: KStateFlow<SyncCoordinator.SyncState>, scope: CoroutineScope) {
        scope.launch {
            state.collect { s ->
                _display.value = Display(
                    provisioned = true,
                    registration = s.registration,
                    deactivated = s.deactivated,
                    clockDriftWarning = s.clockDriftWarning,
                    lastError = s.lastError,
                    heartbeatOk = s.lastHeartbeatAtMs != null &&
                        s.consecutiveHeartbeatFailures == 0,
                )
                pendingPlayLogHours = s.pendingPlayLogHours
                upcomingLoops = s.upcomingLoops
                upcomingReady = s.upcomingReady
                serverPlaylistVersion = s.serverPlaylistVersion
                clockOffsetMs = s.clockOffsetMs
                lastHeartbeatAtMs = s.lastHeartbeatAtMs
            }
        }
    }
}
