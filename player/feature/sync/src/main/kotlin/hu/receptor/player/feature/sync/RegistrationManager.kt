package hu.receptor.player.feature.sync

import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.data.network.DeviceSecretStore
import hu.receptor.player.data.network.PlayerApiError
import hu.receptor.player.data.network.dto.HardwareDto
import hu.receptor.player.data.network.dto.RegisterRequest

/** What the app should be doing right now, from the credential's point of view. */
sealed interface RegistrationState {
    /** No token and no secret: the unit was never provisioned, or was reset. */
    data object AwaitingProvisioning : RegistrationState
    /** A token is held but not yet redeemed. */
    data object TokenHeld : RegistrationState
    data class Registered(val deviceId: String) : RegistrationState
    /**
     * The token is dead (consumed, expired or unknown) and no secret was obtained. An
     * operator must issue a new token in `/lejatszok`; nothing the device does will help.
     */
    data class TokenUnusable(val reason: String) : RegistrationState
}

/**
 * Redeems the single-use registration token exactly once, then keeps the secret.
 *
 * Registration is a one-time flow by design: the operator issues a token in the web admin
 * UI and it is transferred to the device by the provisioning script. There is no
 * zero-touch path and no retry that can recover a dead token.
 */
class RegistrationManager(
    private val apiSource: ApiSource,
    private val secrets: DeviceSecretStore,
    private val tokenSource: RegistrationTokenSource,
    private val telemetry: DeviceTelemetryProvider,
    private val hardware: HardwareInfo,
    private val log: PlayerLog = PlayerLog.NoOp,
) {

    interface RegistrationTokenSource {
        fun registrationToken(): String?
        /** Called after a successful redemption: a single-use token must not linger. */
        fun clearRegistrationToken()
    }

    /** Static facts about the box, gathered once. */
    data class HardwareInfo(
        val androidVersion: String,
        val manufacturer: String,
        val model: String,
        /** Logical, orientation-corrected dimensions — see HardwareDto. */
        val screenWidthPx: Int,
        val screenHeightPx: Int,
    )

    fun state(): RegistrationState {
        secrets.deviceId()?.let { return RegistrationState.Registered(it) }
        return if (tokenSource.registrationToken() != null) RegistrationState.TokenHeld
        else RegistrationState.AwaitingProvisioning
    }

    /**
     * Redeems the token if one is held and no secret exists yet. Safe to call repeatedly:
     * it is a no-op once registered.
     */
    suspend fun ensureRegistered(): RegistrationState {
        if (secrets.deviceSecret() != null) {
            return RegistrationState.Registered(secrets.deviceId().orEmpty())
        }
        val token = tokenSource.registrationToken()
            ?: return RegistrationState.AwaitingProvisioning
        val api = apiSource.current()
            ?: return RegistrationState.AwaitingProvisioning

        val request = RegisterRequest(
            registrationToken = token,
            hardware = HardwareDto(
                androidVersion = hardware.androidVersion,
                manufacturer = hardware.manufacturer,
                model = hardware.model,
                appVersion = telemetry.appVersion(),
                screenWidthPx = hardware.screenWidthPx,
                screenHeightPx = hardware.screenHeightPx,
            ),
        )

        return api.register(request).fold(
            onSuccess = { response ->
                secrets.store(response.deviceId, response.deviceSecret, response.assetId)
                // The secret is returned exactly once, so it must be persisted before the
                // token is dropped — losing it means an operator has to issue a new token.
                tokenSource.clearRegistrationToken()
                log.i(TAG, "Registered as ${response.assetId} on ${response.networkName}")
                RegistrationState.Registered(response.deviceId)
            },
            onFailure = { error ->
                when (error) {
                    // These three are terminal: no amount of retrying revives a dead token.
                    is PlayerApiError.RegistrationTokenUsed,
                    is PlayerApiError.RegistrationTokenExpired,
                    is PlayerApiError.Unauthorized -> {
                        log.e(TAG, "Registration token unusable: ${error.message}")
                        RegistrationState.TokenUnusable(error.message ?: "unknown")
                    }
                    // Everything else is worth retrying on the next tick — a site network
                    // that is down at boot is ordinary, not a provisioning failure.
                    else -> {
                        log.w(TAG, "Registration deferred: ${error.message}")
                        RegistrationState.TokenHeld
                    }
                }
            },
        )
    }

    /**
     * Called when an authenticated call returns 401.
     *
     * [presentedSecret] is the credential that call actually used, and comparing it against
     * the stored one is load-bearing rather than defensive. The heartbeat and playlist
     * loops run independently: one can be registering while the other is mid-flight with no
     * credential at all. Clearing unconditionally meant the second loop's 401 wiped the
     * secret the first had just obtained, and the two then destroyed each other's work
     * indefinitely — observed on a real device as a registration loop that never settled.
     *
     * A rejection only means anything about the credential it was issued against.
     */
    fun onCredentialRejected(presentedSecret: String?) {
        val current = secrets.deviceSecret()
        if (current == null) return
        if (presentedSecret != current) {
            log.w(TAG, "Ignoring stale 401: it was issued against a credential we no longer hold")
            return
        }
        log.e(TAG, "Device credential rejected; clearing secret and awaiting re-provisioning")
        secrets.clear()
    }

    private companion object { const val TAG = "Registration" }
}
