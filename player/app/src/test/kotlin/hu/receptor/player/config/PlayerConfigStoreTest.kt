package hu.receptor.player.config

import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The provisioning guard is a security property, not a convenience: `ProvisioningReceiver`
 * has to be exported so `adb shell am broadcast` can reach it from the shell UID, and
 * "refuses an already-provisioned unit" is one of the three things that makes that
 * acceptable. See docs/decisions.md, D9.
 */
@RunWith(RobolectricTestRunner::class)
class PlayerConfigStoreTest {

    private fun store() =
        PlayerConfigStore(ApplicationProvider.getApplicationContext())

    @Test
    fun `starts unprovisioned`() {
        val store = store()
        assertThat(store.isProvisioned).isFalse()
        assertThat(store.serverUrl).isNull()
        assertThat(store.registrationToken).isNull()
    }

    @Test
    fun `accepts the first provisioning`() {
        val store = store()

        assertThat(store.acceptProvisioning("https://receptor.example.hu", "token-1")).isTrue()

        assertThat(store.isProvisioned).isTrue()
        assertThat(store.serverUrl).isEqualTo("https://receptor.example.hu")
        assertThat(store.registrationToken).isEqualTo("token-1")
    }

    @Test
    fun `refuses a second provisioning and keeps the original server`() {
        val store = store()
        store.acceptProvisioning("https://receptor.example.hu", "token-1")

        // A hostile or stray broadcast must not be able to repoint a live screen.
        assertThat(store.acceptProvisioning("https://attacker.example", "token-2")).isFalse()

        assertThat(store.serverUrl).isEqualTo("https://receptor.example.hu")
        assertThat(store.registrationToken).isEqualTo("token-1")
    }

    @Test
    fun `trims a trailing slash so URL joining cannot double up`() {
        val store = store()
        store.acceptProvisioning("https://receptor.example.hu/", "token-1")
        assertThat(store.serverUrl).isEqualTo("https://receptor.example.hu")
    }

    @Test
    fun `clearing the token leaves the unit provisioned`() {
        val store = store()
        store.acceptProvisioning("https://receptor.example.hu", "token-1")

        // The token is single-use: once redeemed it must not linger, but the unit stays
        // provisioned and must not accept a new server.
        store.clearRegistrationToken()

        assertThat(store.registrationToken).isNull()
        assertThat(store.isProvisioned).isTrue()
        assertThat(store.acceptProvisioning("https://attacker.example", "token-2")).isFalse()
    }

    @Test
    fun `full volume unless a screen is explicitly silenced`() {
        val store = store()
        // Unconfigured: sound on at 100% (D46, 2026-10-22).
        assertThat(store.audioVolumePercent).isEqualTo(100)

        store.audioVolumePercent = 60
        assertThat(store.audioVolumePercent).isEqualTo(60)

        store.audioVolumePercent = 0
        assertThat(store.audioVolumePercent).isNull()

        store.audioVolumePercent = 400
        assertThat(store.audioVolumePercent).isEqualTo(100)
    }

    @Test
    fun `an explicit silence survives a new store instance`() {
        store().audioVolumePercent = 0

        // Stored as 0, not removed — so an update cannot turn a silenced screen back on.
        assertThat(store().audioVolumePercent).isNull()
    }
}
