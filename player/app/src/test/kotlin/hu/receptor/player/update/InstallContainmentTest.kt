package hu.receptor.player.update

import com.google.common.truth.Truth.assertThat
import org.junit.Test
import java.io.File

/**
 * Only the updater may install packages. A second install path would bypass every check the
 * updater makes — rollout, verification, the install window, the attempt cap — and on a fleet
 * a bad install is 25 screens. Same source-scan approach as MediaRequestContainmentTest.
 */
class InstallContainmentTest {

    private val repoRoot: File = generateSequence(File("").absoluteFile) { it.parentFile }
        .first { File(it, "settings.gradle.kts").isFile }

    private val allowed = setOf("SilentApkInstaller.kt", "InstallStatusReceiver.kt")

    private fun code(file: File): String =
        file.readText()
            .replace(Regex("/\\*.*?\\*/", RegexOption.DOT_MATCHES_ALL), "")
            .lines().joinToString("\n") { it.substringBefore("//") }

    private fun mainSources(): List<File> =
        repoRoot.walkTopDown()
            .onEnter { it.name !in setOf("build", ".git", ".gradle", ".kotlin", "test") }
            .filter { it.isFile && it.extension == "kt" }
            .toList()

    @Test fun `PackageInstaller is used only by the self-updater`() {
        val offenders = mainSources()
            .filter { it.name !in allowed }
            .filter { code(it).contains("PackageInstaller") }
            .map { it.relativeTo(repoRoot).path }

        assertThat(offenders).isEmpty()
    }

    @Test fun `the scan sees the installer it is guarding`() {
        assertThat(mainSources().map { it.name }).containsAtLeastElementsIn(allowed)
    }
}
