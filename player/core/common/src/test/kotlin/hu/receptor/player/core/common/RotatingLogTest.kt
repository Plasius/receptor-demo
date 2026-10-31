package hu.receptor.player.core.common

import com.google.common.truth.Truth.assertThat
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class RotatingLogTest {

    @get:Rule val temp = TemporaryFolder()

    private fun log(maxBytes: Long = 1_000, files: Int = 3) =
        RotatingLog(temp.newFolder(), maxBytesPerFile = maxBytes, fileCount = files) { 0L }

    @Test fun `tail returns the newest bytes in order, across a rotation`() {
        val log = log(maxBytes = 200, files = 3)
        repeat(30) { log.append('I', "Test", "line-$it") }

        val text = log.tail(300).decodeToString()

        assertThat(text.length).isEqualTo(300)
        assertThat(text).contains("line-29")
        assertThat(text.indexOf("line-28")).isLessThan(text.indexOf("line-29"))
        assertThat(log.tail(1_000_000).size.toLong()).isEqualTo(log.totalBytes())
    }

    @Test fun `tail of an empty log is empty`() {
        assertThat(log().tail(100)).isEmpty()
    }

    @Test fun `lines are written and read back`() {
        val log = log()
        log.append('I', "Test", "hello")
        log.append('W', "Test", "trouble")

        val recent = log.readRecent()
        assertThat(recent.any { it.contains("I Test: hello") }).isTrue()
        assertThat(recent.any { it.contains("W Test: trouble") }).isTrue()
    }

    @Test fun `the log is bounded, so it cannot threaten a 32GB device`() {
        val log = log(maxBytes = 500, files = 3)
        repeat(500) { log.append('I', "Test", "a message long enough to force rotation $it") }

        // Three files of 500 bytes is the hard ceiling, whatever the volume.
        assertThat(log.totalBytes()).isAtMost(3 * 500L + 200)
    }

    @Test fun `the newest lines survive rotation`() {
        // The incident someone is asking about is usually the most recent one.
        val log = log(maxBytes = 400, files = 3)
        repeat(200) { log.append('I', "Test", "message $it") }

        assertThat(log.readRecent().last()).contains("message 199")
    }

    @Test fun `the log reads forwards in time across rotation boundaries`() {
        // player.0 is the newest file, so reading files in index order produces a log that
        // jumps backwards at each boundary — misleading precisely when someone is
        // reconstructing an incident.
        val log = log(maxBytes = 300, files = 3)
        repeat(100) { log.append('I', "Test", "message $it") }

        val numbers = log.readRecent().mapNotNull {
            Regex("message (\\d+)").find(it)?.groupValues?.get(1)?.toInt()
        }
        assertThat(numbers).isInOrder()
        assertThat(numbers).isNotEmpty()
    }

    @Test fun `a stack trace is captured but truncated`() {
        val log = log(maxBytes = 100_000)
        log.append('E', "Test", "it broke", RuntimeException("boom"))

        val line = log.readRecent().single()
        assertThat(line).contains("it broke")
        assertThat(line).contains("boom")
        // One line per entry keeps the file greppable and bounded.
        assertThat(log.readRecent()).hasSize(1)
    }

    @Test fun `an unwritable directory never throws`() {
        // A failed log write must not propagate: losing a line is a nuisance, taking the
        // screen down to report it is a site visit.
        val file = temp.newFile()
        val log = RotatingLog(File(file, "cannot-exist"))
        log.append('I', "Test", "should not throw")
        assertThat(log.readRecent()).isEmpty()
    }
}
