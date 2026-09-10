package hu.receptor.player.feature.update

import java.io.File

/** The platform side of an update. Implemented in :app over PackageInstaller. */
interface ApkInstaller {

    /** The running build. Nothing at or below it is ever offered for install. */
    fun installedVersionCode(): Long

    /** Hands a verified APK to the platform and waits for its verdict. */
    suspend fun install(apk: File, manifest: UpdateManifest): InstallResult
}

sealed interface InstallResult {
    /** Accepted. The platform replaces the app and kills this process, usually within seconds. */
    data object Committed : InstallResult

    data class Refused(val reason: String) : InstallResult
}

/**
 * Failed installs per version, so a build the platform keeps refusing is not retried forever.
 * Persistent: an install attempt can end in a process restart, and the count must survive it.
 */
interface UpdateAttempts {
    fun failures(versionCode: Long): Int
    fun recordFailure(versionCode: Long)
}
