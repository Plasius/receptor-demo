package hu.receptor.player.playout

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class BootSettleTest {

    @Test fun `just after boot it waits out the rest of the settle time`() {
        assertThat(BootSettle.remainingMs(30_000)).isEqualTo(90_000)
    }

    @Test fun `a long-running boot does not wait`() {
        assertThat(BootSettle.remainingMs(BootSettle.SETTLE_AFTER_BOOT_MS)).isEqualTo(0)
        assertThat(BootSettle.remainingMs(3_600_000)).isEqualTo(0)
    }
}
