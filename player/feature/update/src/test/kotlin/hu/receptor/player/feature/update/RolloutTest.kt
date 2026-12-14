package hu.receptor.player.feature.update

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class RolloutTest {

    private val fleet = (1..1000).map { "device-$it" }

    @Test
    fun `named units only, while a canary list is set`() {
        val canary = Rollout(setOf("TESZT-01"), percent = 100)

        assertThat(canary.includes("TESZT-01", "device-1")).isTrue()
        assertThat(canary.includes("TOTEM-07", "device-2")).isFalse()
        assertThat(canary.includes(null, "device-3")).isFalse()
    }

    @Test
    fun `zero and a hundred percent mean none and all`() {
        assertThat(fleet.none { Rollout(null, 0).includes(null, it) }).isTrue()
        assertThat(fleet.all { Rollout(null, 100).includes(null, it) }).isTrue()
    }

    @Test
    fun `a percentage selects roughly that share of the fleet`() {
        val included = fleet.count { Rollout(null, 25).includes(null, it) }
        assertThat(included).isIn(200..300)
    }

    @Test
    fun `widening a release never drops a unit that already had it`() {
        val at10 = fleet.filter { Rollout(null, 10).includes(null, it) }.toSet()
        val at50 = fleet.filter { Rollout(null, 50).includes(null, it) }.toSet()

        assertThat(at50).containsAtLeastElementsIn(at10)
    }

    @Test
    fun `an unregistered unit is only included in a full rollout`() {
        assertThat(Rollout(null, 99).includes(null, null)).isFalse()
        assertThat(Rollout(null, 100).includes(null, null)).isTrue()
    }
}
