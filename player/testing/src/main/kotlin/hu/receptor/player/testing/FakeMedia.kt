package hu.receptor.player.testing

import java.security.MessageDigest

/** A creative the fake server can serve, addressed by the SHA-256 of its actual bytes. */
class FakeMediaAsset(
    val assetId: String,
    val bytes: ByteArray,
    val mimeType: String = "video/mp4",
    val mediaType: String = "video",
    val durationSec: Int = 10,
    val widthPx: Int = 2160,
    val heightPx: Int = 3840,
) {
    /** Bare lowercase hex — matching the server, not the spec document. */
    val contentHash: String = sha256Hex(bytes)
    val sizeBytes: Int get() = bytes.size

    companion object {
        fun sha256Hex(bytes: ByteArray): String =
            MessageDigest.getInstance("SHA-256").digest(bytes)
                .joinToString("") { "%02x".format(it) }

        /**
         * Deterministic pseudo-random bytes. Deterministic matters: a byte-budget assertion
         * has to be reproducible, and incompressible-looking content stops any accidental
         * transport compression from making the numbers lie.
         */
        fun content(seed: String, sizeBytes: Int): ByteArray {
            val out = ByteArray(sizeBytes)
            // FNV-1a over the whole seed, not String.hashCode() masked with `or 1`. That
            // earlier form collapsed consecutive seeds ("a-0" and "a-1") onto the SAME byte
            // stream, so distinct creatives silently shared a content hash — which quietly
            // weakened the budget test by making the cache look better than it was.
            var state = -0x340d631b7bdddcdbL
            for (c in seed) {
                state = state xor c.code.toLong()
                state *= 0x100000001b3L
            }
            state = state or 1L
            for (i in out.indices) {
                state = state * 6364136223846793005L + 1442695040888963407L
                out[i] = (state ushr 33).toByte()
            }
            return out
        }

        /** A creative of realistic size: ~31 MB, a 10 s slot at 25 Mbps 4K H.264. */
        fun realisticVideo(assetId: String, sizeBytes: Int = 31_000_000) =
            FakeMediaAsset(assetId, content(assetId, sizeBytes))

        /** A small stand-in when the test cares about counts rather than bytes. */
        fun small(assetId: String, sizeBytes: Int = 4_096) =
            FakeMediaAsset(assetId, content(assetId, sizeBytes))
    }
}

/** One slot of the fake server's current playlist. */
data class FakeSlot(
    val slotIndex: Int,
    val kind: String,
    val durationSec: Int = 10,
    val bookingId: String? = null,
    val campaignId: String? = null,
    val media: FakeMediaAsset? = null,
) {
    companion object {
        fun direct(index: Int, media: FakeMediaAsset, bookingId: String = "booking-$index") =
            FakeSlot(index, "direct", bookingId = bookingId, media = media)

        /** A sold slot whose booking has no bound creative — a real, reachable state. */
        fun directWithoutCreative(index: Int, bookingId: String = "booking-$index") =
            FakeSlot(index, "direct", bookingId = bookingId, media = null)

        fun empty(index: Int) = FakeSlot(index, "empty")
        fun programmatic(index: Int) = FakeSlot(index, "programmatic")
    }
}
