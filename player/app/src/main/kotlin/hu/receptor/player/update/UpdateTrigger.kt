package hu.receptor.player.update

import hu.receptor.player.feature.update.UpdateCoordinator

/** Process-wide handle on the running updater, for the debug-only "check now" receiver. */
object UpdateTrigger {
    @Volatile var coordinator: UpdateCoordinator? = null
}
