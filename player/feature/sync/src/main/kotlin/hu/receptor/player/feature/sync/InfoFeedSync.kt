package hu.receptor.player.feature.sync

import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.core.common.Sleeper
import hu.receptor.player.core.model.info.InfoFeed
import hu.receptor.player.core.time.WallClock
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import java.io.File

/** Where the last good info feed survives a restart. */
interface InfoFeedStore {
    fun load(): InfoFeed?
    fun save(feed: InfoFeed)
}

/**
 * Keeps the info screen's live data current (spec §6a).
 *
 * Fetches only while the active loop actually contains an info screen — a unit without one
 * never makes the request. On failure it keeps the last good feed, in memory and on disk, so
 * an outage leaves the screen showing slightly old weather rather than nothing. With no feed
 * ever received, the renderer draws the date from the local clock alone.
 */
class InfoFeedSync(
    private val apiSource: ApiSource,
    private val store: InfoFeedStore,
    private val needsFeed: () -> Boolean,
    /** Server-corrected in production, so the quiet hours are the same on every screen. */
    private val wallClock: WallClock = WallClock { System.currentTimeMillis() },
    private val schedule: InfoFeedSchedule = InfoFeedSchedule(),
    /** Per-device delay after the quiet window, so the fleet does not wake in one second. */
    private val stagger: () -> Long = { 0L },
    private val sleeper: Sleeper = Sleeper.Real,
    private val log: PlayerLog = PlayerLog.NoOp,
) {
    private val _feed = MutableStateFlow<InfoFeed?>(null)
    val feed: StateFlow<InfoFeed?> = _feed.asStateFlow()

    @Volatile private var restored = false

    /** Loads the last good feed from disk, once. A fresh fetch always wins over it. */
    fun restore() {
        if (restored) return
        restored = true
        val saved = runCatching { store.load() }.getOrNull() ?: return
        if (_feed.value == null) _feed.value = saved
    }

    /** One fetch. True when a fresh feed arrived; false leaves the last good one in place. */
    suspend fun refreshOnce(): Boolean {
        restore()
        val api = apiSource.current() ?: return false
        return api.info().fold(
            onSuccess = { fresh ->
                _feed.value = fresh
                runCatching { store.save(fresh) }
                    .onFailure { log.w(TAG, "Could not persist info feed", it) }
                true
            },
            onFailure = {
                log.w(TAG, "Info feed refresh failed; showing the last good one (${it.message})")
                false
            },
        )
    }

    fun start(scope: CoroutineScope): Job = scope.launch {
        restore()
        while (isActive) {
            if (!needsFeed()) {
                sleeper.sleep(IDLE_CHECK_MS)
                continue
            }
            val now = wallClock.nowMs()
            if (schedule.isQuiet(now)) {
                sleeper.sleep(schedule.msUntilQuietEnds(now) + stagger())
                continue
            }
            val fresh = refreshOnce()
            sleeper.sleep(schedule.delayAfter(fresh, _feed.value?.refreshAfterSec))
        }
    }

    internal companion object {
        const val TAG = "InfoFeedSync"
        /** How often a unit with no info slot re-checks whether it has gained one. Local only. */
        const val IDLE_CHECK_MS = 30_000L
    }
}

/**
 * The feed as a small JSON file in device-protected storage.
 *
 * Written to a temporary file and renamed into place, so a power cut mid-write leaves the
 * previous good feed rather than half of a new one.
 */
class FileInfoFeedStore(
    private val file: File,
    private val log: PlayerLog = PlayerLog.NoOp,
) : InfoFeedStore {

    private val json = Json { ignoreUnknownKeys = true }

    override fun load(): InfoFeed? {
        if (!file.isFile) return null
        return runCatching { json.decodeFromString(InfoFeed.serializer(), file.readText()) }
            .onFailure { log.w("InfoFeedStore", "Discarding unreadable info feed", it) }
            .getOrNull()
    }

    override fun save(feed: InfoFeed) {
        file.parentFile?.mkdirs()
        val tmp = File(file.path + ".tmp")
        tmp.writeText(json.encodeToString(InfoFeed.serializer(), feed))
        if (!tmp.renameTo(file)) {
            file.delete()
            tmp.renameTo(file)
        }
    }
}
