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
    /** Filled in by Phase 4. */
    @Volatile var pendingPlayLogHours: Int = 0

    /** What this box's decoders can actually do. Belongs in the fleet record. */
    @Volatile var decoderSummary: String? = null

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
            }
        }
    }
}
