package hu.receptor.player.platform

import android.app.Application
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.TruthJUnit.assume
import hu.receptor.player.config.PlayerConfigStore
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File

/**
 * The unit must run on device-protected storage and nothing else. On the first test device
 * it silently did not: the stores normalised to applicationContext, which is credential
 * storage, while every process start migrated credential storage away from under them. The
 * unit came up with no server URL, and one more restart would have replaced its device secret
 * with an empty keyset. See docs/decisions.md, D39.
 */
@RunWith(RobolectricTestRunner::class)
class DeviceStorageTest {

    private val app: Application = ApplicationProvider.getApplicationContext()
    private val protectedDir: File get() = app.createDeviceProtectedStorageContext().dataDir

    @Before
    fun setUp() {
        DeviceStorage.resetForTest()
        // Everything below is meaningless if the two storages are the same directory.
        assume().that(protectedDir).isNotEqualTo(app.dataDir)
    }

    @After
    fun tearDown() = DeviceStorage.resetForTest()

    private fun prefsFile(dataDir: File, name: String) = File(File(dataDir, "shared_prefs"), "$name.xml")

    @Test
    fun `applicationContext stays device-protected`() {
        // Tink and EncryptedSharedPreferences call getApplicationContext() internally, so this
        // is what keeps the device secret's keyset next to the secret it decrypts.
        val storage = DeviceStorage.context(app)

        assertThat(storage.applicationContext.dataDir).isEqualTo(protectedDir)
        assertThat(storage.applicationContext.applicationContext.dataDir).isEqualTo(protectedDir)
    }

    @Test
    fun `a store opened through it writes device-protected storage only`() {
        PlayerConfigStore(DeviceStorage.context(app))
            .acceptProvisioning("https://receptor.example.hu", "token-1")

        assertThat(prefsFile(protectedDir, "player_config").exists()).isTrue()
        assertThat(prefsFile(app.dataDir, "player_config").exists()).isFalse()
    }

    @Test
    fun `every caller gets the same storage`() {
        assertThat(DeviceStorage.context(app)).isSameInstanceAs(DeviceStorage.context(app))
    }

    @Test
    fun `migrates credential-storage preferences from an older install`() {
        app.getSharedPreferences("player_config", Context.MODE_PRIVATE).edit()
            .putString("serverUrl", "https://receptor.example.hu").commit()

        val config = PlayerConfigStore(DeviceStorage.context(app))

        assertThat(config.serverUrl).isEqualTo("https://receptor.example.hu")
        assertThat(prefsFile(app.dataDir, "player_config").exists()).isFalse()
    }

    @Test
    fun `never overwrites an existing device-protected copy`() {
        // The live copy, already migrated.
        app.createDeviceProtectedStorageContext()
            .getSharedPreferences("device_secret", Context.MODE_PRIVATE).edit()
            .putString("secret", "live").commit()
        // A stray credential-storage copy — on the test device, a freshly generated empty
        // keyset that would have replaced the real secret on the next restart.
        app.getSharedPreferences("device_secret", Context.MODE_PRIVATE).edit()
            .putString("secret", "stray").commit()

        val storage = DeviceStorage.context(app)

        assertThat(storage.getSharedPreferences("device_secret", Context.MODE_PRIVATE)
            .getString("secret", null)).isEqualTo("live")
        // Left in place, not deleted: it could be the only other copy of a secret.
        assertThat(prefsFile(app.dataDir, "device_secret").exists()).isTrue()
    }
}
