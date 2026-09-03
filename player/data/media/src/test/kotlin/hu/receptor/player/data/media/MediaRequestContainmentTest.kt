package hu.receptor.player.data.media

import com.google.common.truth.Truth.assertThat
import org.junit.Test
import java.io.File

/**
 * Layer 4 of the four protecting the bandwidth budget: nothing outside `:data:media` may
 * contain code capable of requesting media bytes.
 *
 * Layers 1-3 (module boundary, single funnel, runtime gate) protect the code as written.
 * This one catches the commit that adds "just a small helper" somewhere convenient — the
 * change that looks harmless in review and costs 100x the budget in the field.
 *
 * A source scan rather than bytecode analysis, deliberately: it is dependency-free, runs in
 * milliseconds, and its failure message points at a file a human can open.
 */
class MediaRequestContainmentTest {

    private val repoRoot: File = generateSequence(File("").absoluteFile) { it.parentFile }
        .first { File(it, "settings.gradle.kts").isFile }

    private val allowedDir = File(repoRoot, "data/media/src")

    private fun kotlinSources(): List<File> =
        repoRoot.walkTopDown()
            .onEnter { it.name !in setOf("build", ".git", ".gradle", ".kotlin") }
            .filter { it.isFile && it.extension == "kt" }
            .toList()

    /**
     * Source with comments removed.
     *
     * Necessary because the honest way to keep the media endpoint out of `:data:network` is
     * to write a comment saying so — and a naive text scan then flags the very documentation
     * that enforces the rule. Only executable code should trip this test.
     */
    private fun code(file: File): String =
        file.readText()
            .replace(Regex("/\\*.*?\\*/", RegexOption.DOT_MATCHES_ALL), "")
            .lines().joinToString("\n") { it.substringBefore("//") }

    @Test fun `the media endpoint path appears only in data-media`() {
        val offenders = kotlinSources()
            .filterNot { it.startsWith(allowedDir) }
            .filterNot { it.startsWith(File(repoRoot, "testing/src")) }   // the fake server
            .filter { code(it).contains(MEDIA_PATH) }
            .map { it.relativeTo(repoRoot).path }

        assertThat(offenders).isEmpty()
    }

    @Test fun `the downloader and the gate are not referenced outside data-media`() {
        val offenders = kotlinSources()
            .filterNot { it.startsWith(allowedDir) }
            .filter { file ->
                val text = code(file)
                CONTAINED_TYPES.any { text.contains(it) }
            }
            .map { it.relativeTo(repoRoot).path }

        assertThat(offenders).isEmpty()
    }

    @Test fun `the network module declares no media endpoint`() {
        // :data:network's Retrofit interface must never grow a media method: that would
        // hand every module a way to fetch bytes without passing the cache.
        val networkSources = File(repoRoot, "data/network/src").walkTopDown()
            .filter { it.isFile && it.extension == "kt" }

        val offenders = networkSources
            .filter { code(it).contains(MEDIA_PATH) }
            .map { it.relativeTo(repoRoot).path }
            .toList()

        assertThat(offenders).isEmpty()
    }

    @Test fun `the scan actually inspects a meaningful number of files`() {
        // Guards the guard. A refactor that moved sources or broke the walk would make
        // every test above pass vacuously, which is worse than not having them.
        assertThat(kotlinSources().size).isAtLeast(30)
        assertThat(kotlinSources().any { it.startsWith(allowedDir) }).isTrue()
        // And the comment stripper must not be so aggressive that it empties real files.
        val downloader = File(repoRoot, "data/media/src/main/kotlin/hu/receptor/player/data/media/MediaDownloader.kt")
        assertThat(code(downloader)).contains(MEDIA_PATH)
    }

    private companion object {
        const val MEDIA_PATH = "api/player/media"
        val CONTAINED_TYPES = listOf("MediaDownloader", "MediaFetchGate", "DownloadOutcome")
    }
}
