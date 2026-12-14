package hu.receptor.player.core.model

/**
 * What a unit should play now and at every known future moment.
 *
 * Exists for units that will be offline when a campaign starts: the server sends each future
 * loop ahead, with the instant it takes effect, so the unit switches by its own (battery-
 * backed) clock with no network at all — and survives reboots in between, because the whole
 * schedule is stored with the playlist JSON.
 *
 * [current] is what the server says plays now; [upcoming] entries replace it at their
 * [ScheduledLoop.effectiveFromMs], each valid until the next.
 */
data class LoopSchedule(
    val current: Loop,
    val upcoming: List<ScheduledLoop> = emptyList(),
) {
    /** The loop that should be playing at [nowMs]. */
    fun activeAt(nowMs: Long): Loop =
        upcoming.filter { it.effectiveFromMs <= nowMs }.maxByOrNull { it.effectiveFromMs }?.loop ?: current

    /** Every creative the schedule can show, now or later — all of it is downloaded in advance. */
    fun requiredMedia(): List<MediaRef> =
        (listOf(current) + upcoming.map { it.loop }).flatMap { it.requiredMedia() }.distinctBy { it.contentHash.hex }

    /** Creatives only a future loop needs. */
    fun upcomingOnlyMedia(): List<MediaRef> {
        val now = current.requiredMedia().map { it.contentHash.hex }.toSet()
        return requiredMedia().filterNot { it.contentHash.hex in now }
    }
}

data class ScheduledLoop(val effectiveFromMs: Long, val loop: Loop)
