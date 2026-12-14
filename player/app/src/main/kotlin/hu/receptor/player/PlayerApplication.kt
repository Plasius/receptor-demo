package hu.receptor.player

import android.app.Application
import android.content.Intent
import androidx.work.Configuration
import hu.receptor.player.service.PlayerService
import dagger.hilt.android.HiltAndroidApp

@HiltAndroidApp
class PlayerApplication : Application(), Configuration.Provider {

    /**
     * WorkManager initialises on first use instead of through androidx.startup.
     *
     * The startup provider is not direct-boot aware, and this process is usually started at
     * LOCKED_BOOT_COMPLETED — so the provider never ran for it and every `getInstance` threw
     * ("WorkManager is not initialized properly"), crashing the service on each boot. On-demand
     * initialisation works whenever the user is unlocked, which PlayerService checks first.
     */
    override val workManagerConfiguration: Configuration
        get() = Configuration.Builder().build()

    override fun onCreate() {
        super.onCreate()
        // The service is also started by BootReceiver and re-checked by the watchdog.
        // Starting it here covers the case the system revives the process without a boot.
        startForegroundService(Intent(this, PlayerService::class.java))
    }
}
