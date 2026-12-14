package hu.receptor.player.feature.update

import hu.receptor.player.core.common.FleetStagger

/**
 * Which units a release is for.
 *
 * A bad build must not reach 25 screens at once (D6), so a release goes out in stages: first
 * to named units by asset id — the canary — then to a percentage of the fleet. Named units
 * take precedence: while [assetIds] is set, the percentage is ignored.
 *
 * A unit's percentage bucket is fixed by its device id, so widening a release from 10% to
 * 50% keeps every unit that already had it, and the same units are always the early ones.
 */
data class Rollout(val assetIds: Set<String>?, val percent: Int) {

    fun includes(assetId: String?, deviceId: String?): Boolean = when {
        assetIds != null -> assetId != null && assetId in assetIds
        percent >= 100 -> true
        percent <= 0 -> false
        // Unregistered: it has no stable bucket, and an unregistered unit is not playing
        // anything worth a staged rollout decision yet.
        deviceId.isNullOrEmpty() -> false
        else -> FleetStagger.offsetMs(deviceId, 100) < percent
    }
}
