package hu.receptor.player.provisioning

/** One minute's view of the unit's connection during an outage. */
data class OutageSample(
    val wifiEnabled: Boolean,
    val hasNetwork: Boolean,
    val wifiState: String,
    /** Null when not associated. */
    val rssi: Int?,
    val savedNetworks: Int,
    val temperatureC: Int?,
)

/**
 * What an outage looked like from the unit, reported once it can talk again.
 *
 * DEMO-06-1 was offline for 14.5 hours and came back with nothing to show why (2026-10-31): the
 * server cannot see a unit that cannot reach it. So the unit keeps this tally, across reboots, and
 * sends it as one heartbeat event on its return.
 */
data class OutageSummary(
    val startedAtMs: Long,
    val samples: Int = 0,
    val wifiOffSamples: Int = 0,
    val noNetworkSamples: Int = 0,
    val lastWifiState: String = "",
    val worstRssi: Int? = null,
    val bestRssi: Int? = null,
    val savedNetworks: Int = 0,
    val maxTemperatureC: Int? = null,
) {
    fun plus(s: OutageSample) = copy(
        samples = samples + 1,
        wifiOffSamples = wifiOffSamples + if (s.wifiEnabled) 0 else 1,
        noNetworkSamples = noNetworkSamples + if (s.hasNetwork) 0 else 1,
        lastWifiState = s.wifiState,
        worstRssi = listOfNotNull(worstRssi, s.rssi).minOrNull(),
        bestRssi = listOfNotNull(bestRssi, s.rssi).maxOrNull(),
        savedNetworks = s.savedNetworks,
        maxTemperatureC = listOfNotNull(maxTemperatureC, s.temperatureC).maxOrNull(),
    )

    /** The event's text: short, because the tamper log keeps 200 characters. */
    fun detail(endedAtMs: Long): String = buildString {
        append("min=").append((endedAtMs - startedAtMs) / 60_000)
        append(" samples=").append(samples)
        append(" wifiOff=").append(wifiOffSamples)
        append(" noNet=").append(noNetworkSamples)
        append(" state=").append(lastWifiState)
        append(" rssi=").append(worstRssi ?: "-").append("..").append(bestRssi ?: "-")
        append(" saved=").append(savedNetworks)
        append(" tempMax=").append(maxTemperatureC ?: "-")
    }

    fun encode(): String = listOf(
        startedAtMs, samples, wifiOffSamples, noNetworkSamples, lastWifiState,
        worstRssi ?: "", bestRssi ?: "", savedNetworks, maxTemperatureC ?: "",
    ).joinToString(SEPARATOR)

    companion object {
        private const val SEPARATOR = "|"

        fun decode(raw: String): OutageSummary? = runCatching {
            val p = raw.split(SEPARATOR)
            OutageSummary(
                startedAtMs = p[0].toLong(), samples = p[1].toInt(), wifiOffSamples = p[2].toInt(),
                noNetworkSamples = p[3].toInt(), lastWifiState = p[4], worstRssi = p[5].toIntOrNull(),
                bestRssi = p[6].toIntOrNull(), savedNetworks = p[7].toInt(), maxTemperatureC = p[8].toIntOrNull(),
            )
        }.getOrNull()
    }
}

/** Keeps the [OutageSummary] going across ticks and reboots. */
class OutageTracker(
    private val load: () -> String?,
    private val save: (String?) -> Unit,
    private val startAfterMs: Long = START_AFTER_MS,
) {
    /**
     * Called on the one-minute tick. Returns the text to report when an outage has just ended.
     *
     * @param lastHeartbeatAtMs the last answered heartbeat since the process started, if any.
     * @param processStartedAtMs so a fresh start is not itself taken for an outage.
     */
    fun onTick(
        nowMs: Long,
        lastHeartbeatAtMs: Long?,
        processStartedAtMs: Long,
        sample: () -> OutageSample,
    ): String? {
        val ongoing = load()?.let(OutageSummary::decode)
        if (lastHeartbeatAtMs != null && nowMs - lastHeartbeatAtMs < startAfterMs) {
            if (ongoing == null) return null
            save(null)
            return ongoing.detail(nowMs)
        }
        val silentSince = maxOf(lastHeartbeatAtMs ?: 0L, processStartedAtMs)
        if (ongoing == null && nowMs - silentSince < startAfterMs) return null
        save((ongoing ?: OutageSummary(startedAtMs = silentSince)).plus(sample()).encode())
        return null
    }

    companion object {
        const val START_AFTER_MS = 5 * 60_000L
    }
}
