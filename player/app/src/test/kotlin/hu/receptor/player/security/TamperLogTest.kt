package hu.receptor.player.security

import android.content.Context
import android.provider.Settings
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import hu.receptor.player.platform.DeviceStorage
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class TamperLogTest {

    private val context: Context = ApplicationProvider.getApplicationContext()
    private fun log() = TamperLog(context)
    /** The test application may already have started the service and logged a boot. */
    @Before fun clear() {
        DeviceStorage.context(context).getSharedPreferences("tamper_log", Context.MODE_PRIVATE).edit().clear().commit()
    }

    private fun boot(count: Int) = Settings.Global.putInt(context.contentResolver, Settings.Global.BOOT_COUNT, count)

    @Test fun `events stay queued until the server acknowledges them`() {
        log().record("pin_failed", detail = "attempt 1")
        log().record("pin_ok")
        val pending = log().pending()
        assertThat(pending.map { it.type }).containsExactly("pin_failed", "pin_ok").inOrder()

        log().acknowledge(listOf(pending.first().id))
        assertThat(log().pending().map { it.type }).containsExactly("pin_ok")
    }

    @Test fun `the first run after an update judges nothing, so no false power loss`() {
        boot(5)
        log().onServiceStart(lastAliveMs = 1_000)
        assertThat(log().pending().map { it.type }).containsExactly("boot")
    }

    @Test fun `a boot without the shutdown flag is a power loss, with it a clean shutdown`() {
        boot(5); log().onServiceStart(1_000)
        log().acknowledge(log().pending().map { it.id })

        boot(6); log().onServiceStart(2_000)
        assertThat(log().pending().map { it.type }).containsExactly("power_loss", "boot").inOrder()
        log().acknowledge(log().pending().map { it.id })

        log().markCleanShutdown(3_000)
        boot(7); log().onServiceStart(3_000)
        assertThat(log().pending().map { it.type }).containsExactly("shutdown_clean", "boot").inOrder()
    }

    @Test fun `an app restart within the same boot records nothing`() {
        boot(5); log().onServiceStart(1_000)
        log().acknowledge(log().pending().map { it.id })
        log().onServiceStart(2_000)
        assertThat(log().pending()).isEmpty()
    }
}
