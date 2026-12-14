package hu.receptor.player.diagnostics

import hu.receptor.player.core.common.MemoryMonitor

/**
 * Everything a technician standing in front of a totem needs, on one screen.
 *
 * The questions this is built to answer, in the order they actually get asked:
 * *is it registered? is it talking to the server? which loop is it playing? has it
 * downloaded everything? how much data has it used this month? is anything wrong?*
 *
 * The bandwidth line matters more than it looks. The app's most expensive possible bug is
 * invisible from the server — every redundant download looks like a legitimate request — so
 * the device has to be able to answer "how much have I pulled?" itself.
 */
data class DiagnosticsReport(
    val assetId: String?,
    val deviceId: String?,
    val serverUrl: String?,
    val appVersion: String,
    val registered: Boolean,
    val heartbeatOk: Boolean,
    val deactivated: Boolean,
    val clockDriftWarning: Boolean,
    val clockOffsetMs: Long,
    val serverPlaylistVersion: String?,
    val activePlaylistVersion: String?,
    val loopFingerprint: String?,
    val slotCount: Int,
    val decoderSummary: String?,
    val cacheFileCount: Int,
    val cacheBytes: Long,
    val bytesDownloaded: Long,
    val mediaRequests: Long,
    val cacheHits: Long,
    /** Which month the transfer figures cover, since the budget is stated per month. */
    val transferMonth: String,
    val pendingPlayLogHours: Int,
    val p99LatenessMs: Long,
    val freeStorageBytes: Long,
    val memory: MemoryMonitor.Sample?,
    val suspectedLeak: String?,
    val lastError: String?,
    val uptimeMs: Long,
) {

    /** Hungarian, per the glossary: this is read by an operator, not a developer. */
    fun render(): String = buildString {
        line("Eszköz", assetId ?: "—")
        line("Állapot", when {
            !registered -> "REGISZTRÁCIÓRA VÁR"
            deactivated -> "LETILTVA"
            heartbeatOk -> "ONLINE"
            else -> "NINCS KAPCSOLAT"
        })
        line("Szerver", serverUrl ?: "nincs beállítva")
        line("Verzió", appVersion)
        append('\n')

        line("Hurok", loopFingerprint?.take(16) ?: "nincs")
        line("Slotok", if (slotCount > 0) slotCount.toString() else "—")
        // The question is only ever "are these the same?", so answer that rather than
        // printing two 71-character hashes an operator would have to compare by eye.
        when {
            activePlaylistVersion == null -> line("Playlist", "—")
            serverPlaylistVersion == null -> line("Playlist", shortVersion(activePlaylistVersion))
            activePlaylistVersion == serverPlaylistVersion ->
                line("Playlist", "naprakész (${shortVersion(activePlaylistVersion)})")
            else -> {
                line("Playlist", "⚠ eltérés — letöltés folyamatban")
                line("  eszköz", shortVersion(activePlaylistVersion))
                line("  szerver", shortVersion(serverPlaylistVersion))
            }
        }
        append('\n')

        line("Gyorsítótár", "$cacheFileCount fájl, ${cacheBytes / 1_000_000} MB")
        // The number that would otherwise only surface on an invoice.
        line("Letöltve ($transferMonth)", "${bytesDownloaded / 1_000_000} MB / $mediaRequests kérés")
        line("Gyorsítótár-találat", cacheHits.toString())
        // Megabytes, not gigabytes: integer division rendered anything under 1 GB as "0 GB",
        // which is exactly the range where free space actually matters.
        line("Szabad tárhely", formatBytes(freeStorageBytes))
        append('\n')

        line("Feltöltésre vár", "$pendingPlayLogHours óra")
        line("Óra eltérés", "${clockOffsetMs / 1000} mp${if (clockDriftWarning) " ⚠" else ""}")
        line("Dekóder", decoderSummary ?: "—")   // kept short by DecoderCapabilities.summary()
        line("Késés (p99)", "$p99LatenessMs ms")
        memory?.let {
            line("Memória", "${it.javaHeapBytes / 1_000_000}/${it.nativeHeapBytes / 1_000_000} MB")
        }
        line("Üzemidő", "${uptimeMs / 3_600_000} óra")

        suspectedLeak?.let { append('\n'); line("⚠ Memória", it) }
        lastError?.let { append('\n'); line("⚠ Hiba", it.take(160)) }
    }

    /**
     * Long values are truncated rather than wrapped.
     *
     * A wrapped value pushes the next label out of the column and the whole panel stops
     * being scannable — which defeats the point of a screen someone reads in five seconds
     * while standing in front of a totem.
     */
    private fun StringBuilder.line(label: String, value: String) {
        val room = (LINE_WIDTH - LABEL_WIDTH).coerceAtLeast(8)
        val fitted = if (value.length <= room) value else value.take(room - 1) + "…"
        append(label.take(LABEL_WIDTH - 1).padEnd(LABEL_WIDTH)).append(fitted).append('\n')
    }

    /**
     * For values that cannot fit beside their label.
     *
     * Truncating a playlist hash or a codec list to fit the column produces something like
     * "avc=c…", which is worse than useless — it looks like data while telling the reader
     * nothing. Giving the value its own indented line keeps the panel scannable and the
     * value complete.
     */
    private fun StringBuilder.wide(label: String, value: String) {
        append(label).append('\n').append("  ").append(value).append('\n')
    }

    /** Enough of the hash to compare two of them by eye, and no more. */
    private fun shortVersion(raw: String): String = raw.removePrefix("sha256:").take(12)

    private fun formatBytes(bytes: Long): String = when {
        bytes >= 1_000_000_000 -> "%.1f GB".format(bytes / 1_000_000_000.0)
        bytes >= 1_000_000 -> "${bytes / 1_000_000} MB"
        else -> "$bytes B"
    }

    private companion object {
        const val LABEL_WIDTH = 20
        /** Fits a 2160px-wide panel at the monospace size used by the overlay. */
        const val LINE_WIDTH = 46
    }
}
