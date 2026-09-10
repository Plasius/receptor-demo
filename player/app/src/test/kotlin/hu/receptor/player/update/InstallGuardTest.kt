package hu.receptor.player.update

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class InstallGuardTest {

    private val ours = setOf("a1b2")
    private val installed = InstallGuard.Candidate("hu.receptor.player", 60, ours)
    private fun apk(pkg: String = "hu.receptor.player", version: Long = 61, signers: Set<String>? = ours) =
        InstallGuard.Candidate(pkg, version, signers)

    @Test fun `accepts a newer build of this app signed with the same key`() {
        assertThat(InstallGuard.refusal(installed, apk(), manifestVersionCode = 61)).isNull()
    }

    @Test fun `refuses another package`() {
        assertThat(InstallGuard.refusal(installed, apk(pkg = "com.example.evil"), 61)).contains("not hu.receptor.player")
    }

    @Test fun `refuses an APK that is not the build the manifest describes`() {
        assertThat(InstallGuard.refusal(installed, apk(version = 62), 61)).contains("manifest says 61")
    }

    @Test fun `refuses the same or an older version`() {
        assertThat(InstallGuard.refusal(installed, apk(version = 60), 60)).contains("not newer")
    }

    @Test fun `refuses a different signing key`() {
        assertThat(InstallGuard.refusal(installed, apk(signers = setOf("ffff")), 61)).contains("different key")
    }

    @Test fun `leaves the signer check to the platform when it could not read the archive`() {
        assertThat(InstallGuard.refusal(installed, apk(signers = null), 61)).isNull()
    }
}
