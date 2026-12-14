package hu.receptor.player.update

/**
 * Checks made before an APK is handed to the platform.
 *
 * The platform enforces package name, version and signer itself. Checking first turns an
 * install that would fail — and cost a session, a logged failure and one of three attempts —
 * into a precise reason in the log, and catches a manifest that describes one build while its
 * URL serves another.
 */
object InstallGuard {

    /** [signers] are SHA-256 digests of the signing certificates; null when the platform did not say. */
    data class Candidate(val packageName: String?, val versionCode: Long, val signers: Set<String>?)

    fun refusal(installed: Candidate, candidate: Candidate, manifestVersionCode: Long): String? = when {
        candidate.packageName != installed.packageName ->
            "APK is ${candidate.packageName}, not ${installed.packageName}"
        candidate.versionCode != manifestVersionCode ->
            "APK is version ${candidate.versionCode} but the manifest says $manifestVersionCode"
        candidate.versionCode <= installed.versionCode ->
            "APK version ${candidate.versionCode} is not newer than installed ${installed.versionCode}"
        // Only an explicit mismatch refuses. If the platform could not report an archive's
        // signers, it still enforces them at install time — refusing here would block every
        // update on a build where that lookup is incomplete.
        candidate.signers != null && installed.signers != null && candidate.signers != installed.signers ->
            "APK is signed with a different key"
        else -> null
    }
}
