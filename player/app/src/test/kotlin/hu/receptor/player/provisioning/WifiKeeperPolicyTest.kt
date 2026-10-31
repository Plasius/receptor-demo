package hu.receptor.player.provisioning

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class WifiKeeperPolicyTest {

    private val policy = WifiKeeperPolicy(graceMs = 120_000, retryMs = 120_000)
    private val nets = listOf("Site", "Hotspot")

    @Test
    fun `does nothing while online`() {
        (0L..600_000L step 60_000).forEach {
            assertThat(policy.onTick(it, online = true, candidates = nets)).isNull()
        }
    }

    @Test
    fun `gives the platform a grace period before stepping in`() {
        assertThat(policy.onTick(0, online = false, candidates = nets)).isNull()
        assertThat(policy.onTick(60_000, online = false, candidates = nets)).isNull()
        assertThat(policy.onTick(120_000, online = false, candidates = nets)).isNotNull()
    }

    @Test
    fun `asks for one network per retry interval, round robin`() {
        policy.onTick(0, online = false, candidates = nets)
        val asked = (120_000L..600_000L step 60_000).mapNotNull {
            policy.onTick(it, online = false, candidates = nets)
        }
        // 120 s, 240 s, 360 s, 480 s, 600 s: one request every two minutes.
        assertThat(asked).containsExactly("Hotspot", "Site", "Hotspot", "Site", "Hotspot").inOrder()
    }

    @Test
    fun `coming back online resets the grace period`() {
        policy.onTick(0, online = false, candidates = nets)
        assertThat(policy.onTick(120_000, online = false, candidates = nets)).isNotNull()
        policy.onTick(180_000, online = true, candidates = nets)
        assertThat(policy.onTick(240_000, online = false, candidates = nets)).isNull()
        assertThat(policy.onTick(360_000, online = false, candidates = nets)).isNotNull()
    }

    @Test
    fun `Wi-Fi left off comes back on only when it is needed`() {
        assertThat(policy.shouldEnableWifi(online = false, wifiEnabled = false, maintenanceOpen = false)).isTrue()
        assertThat(policy.shouldEnableWifi(online = false, wifiEnabled = true, maintenanceOpen = false)).isFalse()
        // Ethernet, or anything else that works.
        assertThat(policy.shouldEnableWifi(online = true, wifiEnabled = false, maintenanceOpen = false)).isFalse()
        // A technician may have switched it off on purpose.
        assertThat(policy.shouldEnableWifi(online = false, wifiEnabled = false, maintenanceOpen = true)).isFalse()
    }

    @Test
    fun `nothing provisioned, nothing asked`() {
        assertThat(policy.onTick(0, online = false, candidates = emptyList())).isNull()
        assertThat(policy.onTick(600_000, online = false, candidates = emptyList())).isNull()
    }
}
