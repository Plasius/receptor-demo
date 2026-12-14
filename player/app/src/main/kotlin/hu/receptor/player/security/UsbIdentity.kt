package hu.receptor.player.security

import android.hardware.usb.UsbDevice
import java.io.File

/**
 * The `usb_attached` detail (player-api 2026-12-07): `<name>; id=<vid>:<pid>; serial=<serial>`,
 * parts the unit cannot read left out, order kept, at most 200 characters. The server
 * recognises a phone by its `serial=`.
 *
 * The serial: `UsbDevice.getSerialNumber()` throws without a per-device USB permission on
 * Android 10+ (device owner does not exempt it, and granting it needs a dialog), so the
 * kernel's copy is read from sysfs instead, matched by bus and device number. The fleet's
 * Huidu firmware runs SELinux permissive and leaves those files world-readable.
 */
object UsbIdentity {

    fun detail(device: UsbDevice, sysfsRoot: File = SYSFS): String = format(
        name = listOfNotNull(device.manufacturerName, device.productName).joinToString(" "),
        vendorId = device.vendorId,
        productId = device.productId,
        serial = runCatching { device.serialNumber }.getOrNull()?.takeIf { clean(it).isNotEmpty() }
            ?: sysfsSerial(device.deviceName, device.vendorId, device.productId, sysfsRoot),
    )

    fun format(name: String?, vendorId: Int, productId: Int, serial: String?): String = listOfNotNull(
        name?.let(::clean)?.takeIf { it.isNotEmpty() },
        "id=%04x:%04x".format(vendorId, productId),
        serial?.let(::clean)?.takeIf { it.isNotEmpty() }?.let { "serial=$it" },
    ).joinToString("; ").take(MAX)

    /**
     * `/dev/bus/usb/001/004` → the sysfs device whose `busnum` is 1 and `devnum` 4; its ids are
     * checked too, so a device that was swapped in the meantime is not misreported.
     */
    fun sysfsSerial(deviceName: String?, vendorId: Int, productId: Int, root: File = SYSFS): String? = runCatching {
        val parts = deviceName?.trim('/')?.split('/') ?: return null
        val bus = parts.getOrNull(parts.size - 2)?.toIntOrNull() ?: return null
        val dev = parts.lastOrNull()?.toIntOrNull() ?: return null
        root.listFiles().orEmpty().firstNotNullOfOrNull { dir ->
            fun read(name: String) = runCatching { File(dir, name).readText().trim() }.getOrNull()
            val matches = read("busnum")?.toIntOrNull() == bus && read("devnum")?.toIntOrNull() == dev &&
                read("idVendor")?.toIntOrNull(16) == vendorId && read("idProduct")?.toIntOrNull(16) == productId
            if (matches) read("serial")?.let(::clean)?.takeIf { it.isNotEmpty() } else null
        }
    }.getOrNull()

    /** Printable, and no `;` that would break the shape. */
    private fun clean(s: String) = s.filter { it in ' '..'~' && it != ';' }.trim()

    private const val MAX = 200
    private val SYSFS = File("/sys/bus/usb/devices")
}
