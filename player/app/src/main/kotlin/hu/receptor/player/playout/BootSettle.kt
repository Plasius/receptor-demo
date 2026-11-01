package hu.receptor.player.playout

/**
 * How long to hold back the first video after a device boot.
 *
 * DEMO-07-3, 03-1 and 05-2 failed nearly every video for hours, each starting with the first
 * slots after the nightly reboot. The cause is unknown; one theory is a decoder not yet ready at
 * boot, perhaps worse in the cold. An app restart on a long-running boot is not delayed.
 */
object BootSettle {
    const val SETTLE_AFTER_BOOT_MS = 2 * 60_000L

    fun remainingMs(deviceUptimeMs: Long): Long =
        (SETTLE_AFTER_BOOT_MS - deviceUptimeMs).coerceAtLeast(0)
}
