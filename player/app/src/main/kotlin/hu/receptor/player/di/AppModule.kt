package hu.receptor.player.di

import android.content.Context
import android.util.DisplayMetrics
import android.view.WindowManager
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import hu.receptor.player.BuildConfig
import hu.receptor.player.config.PlayerConfigStore
import hu.receptor.player.core.common.MemoryMonitor
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.common.RotatingLog
import hu.receptor.player.core.time.ClockOffsetTracker
import hu.receptor.player.core.time.CorrectedClock
import hu.receptor.player.core.time.DeadlineScheduler
import hu.receptor.player.core.time.MonotonicClock
import hu.receptor.player.core.time.WallClock
import hu.receptor.player.data.network.DeviceSecretStore
import hu.receptor.player.data.network.PlayerApiClient
import hu.receptor.player.data.db.PlayerDatabase
import hu.receptor.player.core.model.PlayLogStore
import hu.receptor.player.data.db.RoomLoopStore
import hu.receptor.player.data.db.RoomPlayLogStore
import hu.receptor.player.data.db.RoomMediaIndex
import hu.receptor.player.data.media.MediaFileStore
import hu.receptor.player.data.media.MediaIndex
import hu.receptor.player.data.media.MediaRepository
import hu.receptor.player.data.media.MediaTransferStats
import hu.receptor.player.data.network.PlayerApiFactory
import hu.receptor.player.feature.sync.ApiSource
import hu.receptor.player.feature.sync.DeviceTelemetryProvider
import hu.receptor.player.feature.sync.MediaSource
import hu.receptor.player.feature.sync.PlayLogRecorder
import hu.receptor.player.feature.sync.RegistrationManager
import hu.receptor.player.platform.AndroidTelemetry
import hu.receptor.player.platform.DeviceStorage
import hu.receptor.player.platform.ElapsedRealtimeClock
import hu.receptor.player.platform.HandlerDeadlineScheduler
import hu.receptor.player.platform.EncryptedDeviceSecretStore
import hu.receptor.player.platform.CompositePlayerLog
import hu.receptor.player.platform.PrefsTransferStatsStore
import hu.receptor.player.platform.SystemWallClock
import hu.receptor.player.watchdog.ServiceLiveness
import okhttp3.OkHttpClient
import javax.inject.Qualifier
import javax.inject.Singleton

/** The device clock as-is. Used for the heartbeat's `sentAt` and for TLS sanity checks. */
@Qualifier @Retention(AnnotationRetention.BINARY) annotation class RawWallClock

/** Device clock plus the server's median offset. This is what stamps play-log hours. */
@Qualifier @Retention(AnnotationRetention.BINARY) annotation class ServerCorrectedClock

/** Storage that survives a reboot and is readable before the device is unlocked. */
@Qualifier @Retention(AnnotationRetention.BINARY) annotation class PlayerStorage

@Module
@InstallIn(SingletonComponent::class)
object AppModule {

    /**
     * Readable before the device is unlocked, so a screen recovers from a power cut without
     * anyone present. See DeviceStorage for the trade-off.
     */
    @Provides @Singleton @PlayerStorage
    fun playerStorageContext(@ApplicationContext context: Context): Context =
        DeviceStorage.context(context)

    @Provides @Singleton
    fun rotatingLog(@PlayerStorage context: Context) =
        RotatingLog(java.io.File(context.filesDir, "logs"))

    @Provides @Singleton
    fun playerLog(rotating: RotatingLog): PlayerLog = CompositePlayerLog(rotating)

    @Provides @Singleton
    fun memoryMonitor() = MemoryMonitor()

    @Provides @Singleton
    fun serviceLiveness(@PlayerStorage context: Context) = ServiceLiveness(context)

    @Provides @Singleton
    fun configStore(@PlayerStorage context: Context) = PlayerConfigStore(context)

    @Provides @Singleton
    fun deviceSecretStore(
        @PlayerStorage context: Context,
        log: PlayerLog,
    ): DeviceSecretStore = EncryptedDeviceSecretStore(context, log)

    @Provides @Singleton @RawWallClock
    fun wallClock(): WallClock = SystemWallClock()

    @Provides @Singleton
    fun monotonicClock(): MonotonicClock = ElapsedRealtimeClock()

    @Provides @Singleton
    fun deadlineScheduler(): DeadlineScheduler = HandlerDeadlineScheduler()

    @Provides @Singleton
    fun clockOffsetTracker() = ClockOffsetTracker()

    @Provides @Singleton @ServerCorrectedClock
    fun correctedClock(
        @RawWallClock wall: WallClock,
        tracker: ClockOffsetTracker,
    ): WallClock = CorrectedClock(wall, tracker)

    @Provides @Singleton
    fun okHttpClient(secrets: DeviceSecretStore): OkHttpClient =
        PlayerApiFactory.okHttpClient(secrets)

    /**
     * Resolves the API client lazily, because the server URL may not exist yet when the
     * process starts: the device-admin broadcast wakes the app before the provisioning
     * broadcast lands. Building this eagerly captured a null and left the unit dead until
     * something restarted the process.
     *
     * Cached once built — the URL never changes for a provisioned unit.
     */
    @Provides @Singleton
    fun apiSource(
        config: PlayerConfigStore,
        client: OkHttpClient,
        @RawWallClock wall: WallClock,
    ): ApiSource = LazyApiSource(config, client, wall)

    @Provides @Singleton
    fun database(@PlayerStorage context: Context): PlayerDatabase =
        PlayerDatabase.create(context)

    @Provides @Singleton
    fun mediaIndex(db: PlayerDatabase): MediaIndex = RoomMediaIndex(db.cachedMedia())

    @Provides @Singleton
    fun loopStore(db: PlayerDatabase) = RoomLoopStore(db.loops())

    @Provides @Singleton
    fun playLogStore(db: PlayerDatabase): PlayLogStore = RoomPlayLogStore(db.playLog())

    @Provides @Singleton
    fun playLogRecorder(store: PlayLogStore, log: PlayerLog) = PlayLogRecorder(store, log)

    @Provides @Singleton
    fun mediaFileStore(@PlayerStorage context: Context): MediaFileStore =
        // filesDir, never getExternalFilesDir: on AOSP signage boxes the emulated external
        // mount is frequently tiny, absent, or not mounted yet at boot — and losing the
        // cache means re-downloading everything.
        MediaFileStore(context.filesDir)

    @Provides @Singleton
    fun mediaTransferStats(@PlayerStorage context: Context) =
        MediaTransferStats(PrefsTransferStatsStore(context))

    /**
     * Resolved lazily, exactly like [apiSource]: the base URL arrives after the process has
     * already started, so anything captured at graph creation captures a null forever.
     */
    @Provides @Singleton
    fun mediaSource(
        index: MediaIndex,
        files: MediaFileStore,
        @ServerCorrectedClock clock: WallClock,
        stats: MediaTransferStats,
        log: PlayerLog,
        client: OkHttpClient,
        config: PlayerConfigStore,
    ): MediaSource = LazyMediaSource(config, index, files, clock, stats, log, client)

    @Provides @Singleton
    fun telemetry(@ApplicationContext context: Context): DeviceTelemetryProvider =
        AndroidTelemetry(context, BuildConfig.VERSION_NAME)

    @Provides @Singleton
    fun hardwareInfo(@ApplicationContext context: Context): RegistrationManager.HardwareInfo {
        // Logical, orientation-corrected dimensions. All 25 units are 3840x2160 panels
        // mounted portrait, and master data holds 2160x3840 — reporting the raw native
        // values would raise 25 spurious mismatch warnings on day one.
        val metrics = DisplayMetrics()
        @Suppress("DEPRECATION")
        (context.getSystemService(Context.WINDOW_SERVICE) as WindowManager)
            .defaultDisplay.getRealMetrics(metrics)
        return AndroidTelemetry.hardwareInfo(metrics.widthPixels, metrics.heightPixels)
    }
}
