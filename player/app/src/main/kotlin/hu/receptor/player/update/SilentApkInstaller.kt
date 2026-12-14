package hu.receptor.player.update

import android.app.PendingIntent
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import hu.receptor.player.core.common.PlayerLog
import hu.receptor.player.feature.update.ApkInstaller
import hu.receptor.player.feature.update.InstallResult
import hu.receptor.player.feature.update.UpdateManifest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File
import java.security.MessageDigest

/**
 * Installs an update with no one at the screen.
 *
 * As device owner, a PackageInstaller session commits without a confirmation dialog — which is
 * the whole point. An adb install over a kiosked unit needed a person at the screen twice (D36):
 * lock task blocked it outright, and vivo then asked for confirmation. This path needs neither.
 *
 * If the platform ever answers PENDING_USER_ACTION anyway, the confirmation is **not** shown:
 * on a kiosk it would sit over the loop with nobody to answer it. The install counts as refused.
 */
class SilentApkInstaller(
    private val context: Context,
    private val log: PlayerLog,
) : ApkInstaller {

    private val pm: PackageManager get() = context.packageManager

    override fun installedVersionCode(): Long = pm.getPackageInfo(context.packageName, 0).longVersionCode

    override suspend fun install(apk: File, manifest: UpdateManifest): InstallResult = withContext(Dispatchers.IO) {
        val dpm = context.getSystemService(DevicePolicyManager::class.java)
        if (!dpm.isDeviceOwnerApp(context.packageName)) {
            return@withContext InstallResult.Refused("not device owner, so a silent install is impossible")
        }

        val installed = describe(pm.getPackageInfo(context.packageName, PackageManager.GET_SIGNING_CERTIFICATES))
        val archive = pm.getPackageArchiveInfo(apk.path, PackageManager.GET_SIGNING_CERTIFICATES)
            ?: return@withContext InstallResult.Refused("not a readable APK")
        InstallGuard.refusal(installed, describe(archive), manifest.versionCode)
            ?.let { return@withContext InstallResult.Refused(it) }

        val installer = pm.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(context.packageName)
            setSize(apk.length())
        }
        val sessionId = installer.createSession(params)
        // Registered before the commit, so a fast verdict cannot arrive with nobody listening.
        val verdict = InstallStatusReceiver.expect(sessionId)
        try {
            installer.openSession(sessionId).use { session ->
                apk.inputStream().use { input ->
                    session.openWrite("player.apk", 0, apk.length()).use { output ->
                        input.copyTo(output)
                        session.fsync(output)
                    }
                }
                val intent = Intent(context, InstallStatusReceiver::class.java)
                    .setAction(InstallStatusReceiver.ACTION)
                val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
                val sender = PendingIntent.getBroadcast(context, sessionId, intent, flags).intentSender
                log.i(TAG, "Committing ${manifest.versionName} (${manifest.versionCode})")
                session.commit(sender)
            }
        } catch (e: Exception) {
            InstallStatusReceiver.forget(sessionId)
            runCatching { installer.abandonSession(sessionId) }
            return@withContext InstallResult.Refused("session failed: ${e.message}")
        }

        // On success the platform kills this process to replace it, usually before this returns.
        val status = withTimeoutOrNull(VERDICT_TIMEOUT_MS) { verdict.await() }
            ?: return@withContext InstallResult.Refused("no verdict from the platform within 5 min")
                .also { InstallStatusReceiver.forget(sessionId) }
        when (status.code) {
            PackageInstaller.STATUS_SUCCESS -> InstallResult.Committed
            PackageInstaller.STATUS_PENDING_USER_ACTION ->
                InstallResult.Refused("the platform asked for confirmation; not shown on a kiosk")
            else -> InstallResult.Refused("status ${status.code}: ${status.message}")
        }
    }

    private fun describe(info: PackageInfo) = InstallGuard.Candidate(
        packageName = info.packageName,
        versionCode = info.longVersionCode,
        signers = info.signingInfo?.apkContentsSigners?.map { sha256(it.toByteArray()) }?.toSet(),
    )

    private fun sha256(bytes: ByteArray) =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    private companion object {
        const val TAG = "SilentApkInstaller"
        const val VERDICT_TIMEOUT_MS = 5 * 60_000L
    }
}
