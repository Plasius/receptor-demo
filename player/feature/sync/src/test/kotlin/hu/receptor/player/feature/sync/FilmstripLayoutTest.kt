package hu.receptor.player.feature.sync

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class FilmstripLayoutTest {

    @Test
    fun `portrait screen in a landscape box is a single row`() {
        val layout = filmstripLayout(1080, 1920, frames = 4, maxWidth = 320, maxHeight = 180)

        assertThat(layout.columns to layout.rows).isEqualTo(4 to 1)
        assertThat(layout.frameWidth to layout.frameHeight).isEqualTo(77 to 138)
    }

    @Test
    fun `landscape screen in a landscape box is a grid`() {
        val layout = filmstripLayout(1920, 1080, frames = 4, maxWidth = 320, maxHeight = 180)

        assertThat(layout.columns to layout.rows).isEqualTo(2 to 2)
    }

    @Test
    fun `the whole strip fits the requested box`() {
        listOf(320 to 180, 640 to 360, 180 to 320, 1920 to 1080).forEach { (w, h) ->
            val layout = filmstripLayout(1080, 1920, frames = 4, maxWidth = w, maxHeight = h)
            assertThat(layout.width).isAtMost(w)
            assertThat(layout.height).isAtMost(h)
        }
    }

    @Test
    fun `frames are placed left to right, then top to bottom, with the gap between`() {
        val layout = FilmstripLayout(columns = 2, rows = 2, frameWidth = 100, frameHeight = 50, gap = 2)

        assertThat((0..3).map(layout::origin))
            .containsExactly(0 to 0, 102 to 0, 0 to 52, 102 to 52).inOrder()
    }

    @Test
    fun `one frame is an ordinary screenshot`() {
        val layout = filmstripLayout(1080, 1920, frames = 1, maxWidth = 320, maxHeight = 180)

        assertThat(layout.width to layout.height).isEqualTo(fitInside(1080, 1920, 320, 180))
    }
}
