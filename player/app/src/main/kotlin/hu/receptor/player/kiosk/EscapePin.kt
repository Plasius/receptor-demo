package hu.receptor.player.kiosk

import java.security.MessageDigest
import java.security.SecureRandom

/**
 * The PIN that suspends the kiosk, and the rules around guessing it.
 *
 * A kiosked unit can strand itself: lock task refuses to show the "Allow USB debugging"
 * screen, so a device that loses its adb authorization cannot be reached over USB at all,
 * and releasing the kiosk needs adb. That happened on the test unit (D36). On a wall-mounted
 * totem the remedy would be a site visit and a factory reset.
 *
 * So there is a way in from the front of the screen — which immediately raises the opposite
 * risk, since these screens stand in public. Hence a PIN rather than a gesture alone, stored
 * as a salted hash because the unit is physically reachable by whoever would abuse it, and a
 * delay that grows with each wrong entry: six digits are trivial to brute-force at machine
 * speed and hopeless at one guess per minute.
 *
 * Pure logic, no Android: the part worth testing is the part that decides.
 */
object EscapePin {

    const val MIN_LENGTH = 4
    const val MAX_LENGTH = 12

    /** Free guesses before the delay starts. Fat fingers on a ladder deserve a few. */
    const val FREE_ATTEMPTS = 3
    const val LOCKOUT_STEP_MS = 60_000L
    const val MAX_LOCKOUT_MS = 15 * 60_000L

    /** `salt:hash`, both hex. Stored; never the PIN itself. */
    fun hash(pin: String, salt: ByteArray = randomSalt()): String {
        require(pin.length in MIN_LENGTH..MAX_LENGTH) { "PIN must be $MIN_LENGTH-$MAX_LENGTH characters" }
        return "${salt.hex()}:${digest(pin, salt).hex()}"
    }

    fun matches(pin: String, stored: String?): Boolean {
        val salt = stored?.substringBefore(':', "")?.takeIf { it.isNotEmpty() }?.unhex() ?: return false
        val expected = stored.substringAfter(':', "").takeIf { it.isNotEmpty() } ?: return false
        return constantTimeEquals(digest(pin, salt).hex(), expected)
    }

    /**
     * How long the next attempt must wait, given how many have already failed.
     *
     * Capped: an unlucky technician must still get in eventually, and a unit that punishes
     * forever has simply reinvented the problem this exists to solve.
     */
    fun lockoutMs(failedAttempts: Int): Long {
        if (failedAttempts <= FREE_ATTEMPTS) return 0
        val steps = (failedAttempts - FREE_ATTEMPTS).toLong()
        return (steps * LOCKOUT_STEP_MS).coerceAtMost(MAX_LOCKOUT_MS)
    }

    private fun digest(pin: String, salt: ByteArray): ByteArray =
        MessageDigest.getInstance("SHA-256").apply {
            update(salt)
            update(pin.toByteArray(Charsets.UTF_8))
        }.digest()

    private fun randomSalt(): ByteArray = ByteArray(16).also { SecureRandom().nextBytes(it) }

    /** Length-independent comparison: the stored value is a hash, so both sides are fixed-size. */
    private fun constantTimeEquals(a: String, b: String): Boolean {
        if (a.length != b.length) return false
        var diff = 0
        for (i in a.indices) diff = diff or (a[i].code xor b[i].code)
        return diff == 0
    }

    private fun ByteArray.hex(): String = joinToString("") { "%02x".format(it) }

    private fun String.unhex(): ByteArray? =
        if (length % 2 != 0) null
        else runCatching {
            ByteArray(length / 2) { substring(it * 2, it * 2 + 2).toInt(16).toByte() }
        }.getOrNull()
}
