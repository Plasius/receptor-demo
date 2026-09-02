package hu.receptor.player.core.common

import kotlinx.coroutines.delay

/**
 * Waiting, as an injectable dependency.
 *
 * The sync loops interleave `delay()` with real network I/O, and those two do not share a
 * clock: `runTest`'s virtual time advances the delays instantly while OkHttp is still doing
 * real work on real threads, so a test that advances time simply races the socket.
 *
 * Injecting the wait removes the race entirely and, more usefully, makes the interval
 * itself observable. A test can assert that the coordinator *asked to wait 300 seconds*
 * because the server said so — which is the actual requirement — rather than inferring it
 * from how many requests arrived in a window.
 */
fun interface Sleeper {
    suspend fun sleep(ms: Long)

    companion object {
        val Real = Sleeper { ms -> delay(ms) }
    }
}
