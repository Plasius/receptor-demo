package hu.receptor.player

import android.app.Application
import android.content.Intent
import hu.receptor.player.service.PlayerService
import dagger.hilt.android.HiltAndroidApp

@HiltAndroidApp
class PlayerApplication : Application() {

    override fun onCreate() {
        super.onCreate()
        // The service is also started by BootReceiver and re-checked by the watchdog.
        // Starting it here covers the case the system revives the process without a boot.
        startForegroundService(Intent(this, PlayerService::class.java))
    }
}
