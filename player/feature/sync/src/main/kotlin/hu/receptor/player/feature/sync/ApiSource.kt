package hu.receptor.player.feature.sync

import hu.receptor.player.data.network.PlayerApiClient

/**
 * Supplies the API client, or null while the unit has no server URL yet.
 *
 * Resolved on every pass rather than captured once at startup, and that is not a
 * refinement — it is a bug fix. The service can start before provisioning lands: the
 * device-admin broadcast wakes the process, `Application.onCreate` starts the service, and
 * the provisioning broadcast arrives moments later. A client captured at construction time
 * is null forever, and the unit stays dead until something restarts the process.
 *
 * On a real box the reboot at the end of `beallitas.sh` would have hidden that. Depending
 * on a reboot to paper over an ordering bug is exactly the kind of thing that resurfaces
 * later on a site nobody wants to drive to.
 */
fun interface ApiSource {
    fun current(): PlayerApiClient?
}
