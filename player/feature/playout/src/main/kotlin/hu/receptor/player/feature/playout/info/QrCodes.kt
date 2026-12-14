package hu.receptor.player.feature.playout.info

import android.graphics.Bitmap
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel

/**
 * QR codes generated on the device (spec §6a): one module per pixel, scaled up with no
 * filtering at draw time so the edges stay sharp at any panel resolution.
 */
object QrCodes {

    fun bitmap(url: String): Bitmap? = runCatching {
        val hints = mapOf(
            EncodeHintType.MARGIN to 1,
            // Medium correction: still scans when a reflection or a smudge covers part of a
            // screen in a public place, without making the code needlessly dense.
            EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M,
        )
        // Zero size asks ZXing for the code's natural size: one pixel per module.
        val matrix = QRCodeWriter().encode(url, BarcodeFormat.QR_CODE, 0, 0, hints)
        val pixels = IntArray(matrix.width * matrix.height) { i ->
            if (matrix[i % matrix.width, i / matrix.width]) DARK else LIGHT
        }
        Bitmap.createBitmap(pixels, matrix.width, matrix.height, Bitmap.Config.ARGB_8888)
    }.getOrNull()

    private const val DARK = 0xFF0B1220.toInt()
    private const val LIGHT = 0xFFFFFFFF.toInt()
}
