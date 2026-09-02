package hu.receptor.player.core.common

/**
 * Logging seam.
 *
 * Not a style preference. `android.util.Log` throws in plain JVM unit tests, and the usual
 * workaround — `unitTests.isReturnDefaultValues = true` — stubs out *every* platform call
 * with a default, which hides real bugs rather than one nuisance. An interface costs
 * nothing and keeps every layer below :app runnable on the JVM.
 *
 * It also gives Phase 5 somewhere to add the rotating on-device log file. That is not
 * optional polish: logcat's ring buffer will have long since discarded whichever incident
 * an operator is asking about on a box that has been up for six weeks.
 */
interface PlayerLog {
    fun d(tag: String, message: String)
    fun i(tag: String, message: String)
    fun w(tag: String, message: String, error: Throwable? = null)
    fun e(tag: String, message: String, error: Throwable? = null)

    companion object {
        /** Used by tests and by any construction path that has no platform logger yet. */
        val NoOp: PlayerLog = object : PlayerLog {
            override fun d(tag: String, message: String) = Unit
            override fun i(tag: String, message: String) = Unit
            override fun w(tag: String, message: String, error: Throwable?) = Unit
            override fun e(tag: String, message: String, error: Throwable?) = Unit
        }
    }
}
