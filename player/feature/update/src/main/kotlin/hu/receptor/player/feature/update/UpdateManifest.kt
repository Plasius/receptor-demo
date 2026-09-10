package hu.receptor.player.feature.update

import hu.receptor.player.core.model.ContentHash
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl

/**
 * What the update host publishes: one small JSON file next to the APK it describes.
 *
 * The manifest is **not** the root of trust. Android refuses to replace an app with an APK
 * signed by a different key, so the worst a compromised host can do is offer builds we signed
 * ourselves. The hash protects against truncation and corruption in transit, and lets a
 * verified download be cached by content — the same content-addressed design as the creative
 * cache, for the same reason: a 28 MB APK fetched on every check would cost 100x the budget.
 */
data class UpdateManifest(
    val versionCode: Long,
    val versionName: String,
    val apkUrl: HttpUrl,
    val sha256: ContentHash,
    val sizeBytes: Long,
    val rollout: Rollout,
    /** Skip the install window. For a hotfix; a normal release installs at night. */
    val installNow: Boolean,
) {
    companion object {
        /** Well above the ~28 MB player, low enough that a bad manifest cannot fill the disk. */
        const val MAX_APK_BYTES = 200L * 1024 * 1024

        private val json = Json { ignoreUnknownKeys = true }

        /**
         * Parses and validates. [apkUrl][UpdateManifest.apkUrl] may be relative, resolved
         * against [manifestUrl], so a release is two files uploaded side by side.
         *
         * Cleartext is refused unless [allowCleartext] — true only in debug builds, for a
         * bench unit updating from a laptop over `adb reverse`.
         */
        fun parse(body: String, manifestUrl: HttpUrl, allowCleartext: Boolean): UpdateManifest {
            val dto = try {
                json.decodeFromString(ManifestDto.serializer(), body)
            } catch (e: Exception) {
                invalid("not a valid manifest: ${e.message}")
            }
            if (dto.versionCode <= 0) invalid("versionCode must be positive")
            if (dto.versionName.isBlank()) invalid("versionName is empty")
            val apkUrl = manifestUrl.resolve(dto.apkUrl) ?: invalid("apkUrl is not a URL: ${dto.apkUrl}")
            if (apkUrl.scheme != "https" && !(allowCleartext && apkUrl.scheme == "http")) {
                invalid("apkUrl must be https: $apkUrl")
            }
            val hash = ContentHash.parseOrNull(dto.sha256) ?: invalid("sha256 is not a SHA-256: ${dto.sha256}")
            if (dto.sizeBytes !in 1..MAX_APK_BYTES) invalid("sizeBytes out of range: ${dto.sizeBytes}")
            val rollout = dto.rollout ?: RolloutDto()
            if (rollout.percent !in 0..100) invalid("rollout.percent must be 0-100")
            return UpdateManifest(
                versionCode = dto.versionCode,
                versionName = dto.versionName,
                apkUrl = apkUrl,
                sha256 = hash,
                sizeBytes = dto.sizeBytes,
                rollout = Rollout(rollout.assetIds?.toSet(), rollout.percent),
                installNow = dto.installNow,
            )
        }

        private fun invalid(message: String): Nothing = throw InvalidManifestException(message)
    }
}

class InvalidManifestException(message: String) : Exception(message)

@Serializable
private data class ManifestDto(
    val versionCode: Long,
    val versionName: String,
    val apkUrl: String,
    val sha256: String,
    val sizeBytes: Long,
    val rollout: RolloutDto? = null,
    val installNow: Boolean = false,
)

@Serializable
private data class RolloutDto(
    val assetIds: List<String>? = null,
    val percent: Int = 100,
)
