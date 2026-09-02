package hu.receptor.player.testing

import hu.receptor.player.core.common.Sleeper
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.yield

/**
 * A [Sleeper] that records what it was asked to wait for and returns immediately, then
 * parks forever after a bounded number of calls.
 *
 * Two things this buys that virtual time does not:
 *
 *  1. **No race with real I/O.** The loops under test do genuine HTTP against MockWebServer.
 *     `runTest`'s virtual clock advances `delay()` instantly while the socket is still in
 *     flight, so a time-advancing test races the network. Here every wait is instant and
 *     every request completes.
 *  2. **The interval becomes directly observable.** "Honours the server's cadence" is
 *     asserted as *the coordinator asked to wait 300 000 ms*, which is the actual
 *     requirement — rather than inferred from how many requests landed in a window.
 *
 * The park at [maxSleeps] is what stops the loop spinning forever once its waits are free.
 */
class TestSleeper(
    private val maxSleeps: Int = 5,
    /**
     * Called on each wait, with the 1-based sleep number and the requested duration.
     *
     * This is how a test changes the world at a known point in the loop — flipping
     * provisioning on, revoking a credential — without racing it. Waiting for a real-time
     * window instead is flaky in both directions: too short and the loop has not reached
     * the interesting state, too long and a loop with free waits has already exhausted its
     * budget and parked.
     */
    private val onSleep: (index: Int, ms: Long) -> Unit = { _, _ -> },
) : Sleeper {

    private val _requested = mutableListOf<Long>()

    /** Every duration the code under test asked to wait, in order. */
    val requested: List<Long> get() = _requested.toList()

    override suspend fun sleep(ms: Long) {
        _requested += ms
        onSleep(_requested.size, ms)
        if (_requested.size >= maxSleeps) awaitCancellation()
        // A real suspension point, not just an instant return. Without it a loop whose
        // waits are free never yields the dispatcher, starving the test that is watching
        // it — which looks exactly like the code under test having hung.
        yield()
    }
}
