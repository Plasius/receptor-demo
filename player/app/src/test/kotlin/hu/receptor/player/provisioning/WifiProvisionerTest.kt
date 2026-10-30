package hu.receptor.player.provisioning

import android.net.wifi.WifiConfiguration
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import hu.receptor.player.core.common.PlayerLog
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The vivo would not join an iPhone hotspot that our app had configured, until the password was
 * typed by hand: the app saved WPA2 only, the hotspot offered WPA3, and Android does not use a
 * WPA2-only entry against a WPA3-only access point. These pin the fix.
 */
@RunWith(RobolectricTestRunner::class)
class WifiProvisionerTest {

    private fun provisioner() = WifiProvisioner(ApplicationProvider.getApplicationContext(), PlayerLog.NoOp)

    private fun WifiConfiguration.uses(km: Int) = allowedKeyManagement.get(km)

    @Test @Config(sdk = [30])
    @Suppress("DEPRECATION")
    fun `Android 10 and newer save both WPA2 and WPA3`() {
        val configs = provisioner().configsFor("operator-hotspot", "12341234")

        assertThat(configs).hasSize(2)
        assertThat(configs.map { it.SSID }.toSet()).containsExactly("\"operator-hotspot\"")
        assertThat(configs[0].uses(WifiConfiguration.KeyMgmt.WPA_PSK)).isTrue()
        assertThat(configs[1].uses(WifiConfiguration.KeyMgmt.SAE)).isTrue()
        assertThat(configs.all { it.preSharedKey == "\"12341234\"" }).isTrue()
    }

    @Test @Config(sdk = [30])
    @Suppress("DEPRECATION")
    fun `Android 9 has no WPA3, so WPA2 only`() {
        // Robolectric cannot boot this app below its minSdk, so the version is passed in.
        val configs = provisioner().configsFor("operator-hotspot", "12341234", sdkInt = 28)

        assertThat(configs).hasSize(1)
        assertThat(configs.single().uses(WifiConfiguration.KeyMgmt.WPA_PSK)).isTrue()
    }

    @Test @Config(sdk = [30])
    @Suppress("DEPRECATION")
    fun `an open network is saved once, without a password`() {
        val configs = provisioner().configsFor("Starbucks HotSpot", null)

        assertThat(configs).hasSize(1)
        assertThat(configs.single().uses(WifiConfiguration.KeyMgmt.NONE)).isTrue()
    }

    @Test fun `a hidden network is flagged on every security variant`() {
        val configs = provisioner().configsFor("Rejtett", "12341234", hidden = true)
        assertThat(configs).isNotEmpty()
        assertThat(configs.all { it.hiddenSSID }).isTrue()
        assertThat(provisioner().configsFor("Látható", "12341234").none { it.hiddenSSID }).isTrue()
    }
}
