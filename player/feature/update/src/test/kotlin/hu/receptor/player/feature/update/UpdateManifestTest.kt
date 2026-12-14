package hu.receptor.player.feature.update

import com.google.common.truth.Truth.assertThat
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertThrows
import org.junit.Test

class UpdateManifestTest {

    private val base = "https://updates.example.hu/player/manifest.json".toHttpUrl()
    private val hash = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"

    private fun json(
        apkUrl: String = "player-42.apk",
        sha256: String = hash,
        sizeBytes: Long = 28_000_000,
        extra: String = "",
    ) = """{"versionCode":42,"versionName":"0.2.42","apkUrl":"$apkUrl","sha256":"$sha256",
        |"sizeBytes":$sizeBytes$extra}""".trimMargin()

    @Test
    fun `resolves a relative APK URL against the manifest`() {
        val manifest = UpdateManifest.parse(json(), base, allowCleartext = false)

        assertThat(manifest.apkUrl.toString()).isEqualTo("https://updates.example.hu/player/player-42.apk")
        assertThat(manifest.versionCode).isEqualTo(42)
        assertThat(manifest.sha256.hex).isEqualTo(hash)
        assertThat(manifest.rollout).isEqualTo(Rollout(null, 100))
        assertThat(manifest.installNow).isFalse()
    }

    @Test
    fun `reads rollout and installNow`() {
        val manifest = UpdateManifest.parse(
            json(extra = ""","rollout":{"assetIds":["TESZT-01"]},"installNow":true"""),
            base, allowCleartext = false,
        )
        assertThat(manifest.rollout.assetIds).containsExactly("TESZT-01")
        assertThat(manifest.installNow).isTrue()
    }

    @Test
    fun `ignores fields it does not know, so the format can grow`() {
        UpdateManifest.parse(json(extra = ""","releaseNotes":"x""""), base, allowCleartext = false)
    }

    @Test
    fun `refuses cleartext outside debug builds`() {
        val url = "http://localhost:8765/manifest.json".toHttpUrl()
        assertThrows(InvalidManifestException::class.java) {
            UpdateManifest.parse(json(), url, allowCleartext = false)
        }
        assertThat(UpdateManifest.parse(json(), url, allowCleartext = true).apkUrl.scheme).isEqualTo("http")
    }

    @Test
    fun `refuses a malformed hash`() {
        assertThrows(InvalidManifestException::class.java) {
            UpdateManifest.parse(json(sha256 = "abc"), base, allowCleartext = false)
        }
    }

    @Test
    fun `refuses sizes that are empty or absurd`() {
        listOf(0L, UpdateManifest.MAX_APK_BYTES + 1).forEach { size ->
            assertThrows(InvalidManifestException::class.java) {
                UpdateManifest.parse(json(sizeBytes = size), base, allowCleartext = false)
            }
        }
    }

    @Test
    fun `refuses something that is not a manifest`() {
        assertThrows(InvalidManifestException::class.java) {
            UpdateManifest.parse("<html>502 Bad Gateway</html>", base, allowCleartext = false)
        }
    }
}
