package hu.receptor.player.feature.sync

import hu.receptor.player.data.media.MediaRepository

/**
 * Supplies the media repository, or null while the unit has no server URL yet.
 *
 * The exact counterpart of [ApiSource], and for the same reason — but this one was found
 * the hard way. Fixing only [ApiSource] left the repository still captured once at service
 * start, so a unit that started before provisioning would register and heartbeat happily
 * while never once polling the playlist. That is a worse failure than the original: the box
 * reports itself online and healthy, and shows nothing.
 *
 * Anything needing the base URL must be resolved per use, not at construction.
 */
fun interface MediaSource {
    fun current(): MediaRepository?
}
