package hu.receptor.player.update

import android.content.Context
import hu.receptor.player.feature.update.UpdateAttempts

/** Install failures per version. Only the latest version is kept, so the file stays tiny. */
class PrefsUpdateAttempts(context: Context) : UpdateAttempts {

    // The context as given — never applicationContext, which leaves device-protected storage (D39).
    private val prefs = context.getSharedPreferences("update_attempts", Context.MODE_PRIVATE)

    override fun failures(versionCode: Long): Int = prefs.getInt(key(versionCode), 0)

    override fun recordFailure(versionCode: Long) {
        val next = failures(versionCode) + 1
        prefs.edit().clear().putInt(key(versionCode), next).apply()
    }

    private fun key(versionCode: Long) = "failures_$versionCode"
}
