package hu.receptor.player.security

import com.google.common.truth.Truth.assertThat
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class DebugConnectionTest {

    @get:Rule val tmp = TemporaryFolder()

    @Test fun `usb detail has the fixed shape and leaves out what is unknown`() {
        assertThat(UsbIdentity.format("Unisoc Unisoc Phone", 0x1782, 0x4001, "0123456789ABCDEF"))
            .isEqualTo("Unisoc Unisoc Phone; id=1782:4001; serial=0123456789ABCDEF")
        assertThat(UsbIdentity.format("", 0x1782, 0x4001, null)).isEqualTo("id=1782:4001")
        assertThat(UsbIdentity.format("A;B\n", 0x1, 0x2, " ")).isEqualTo("AB; id=0001:0002")
        assertThat(UsbIdentity.format("x".repeat(300), 1, 2, "s")).hasLength(200)
    }

    @Test fun `serial is read from the sysfs device with the same bus, device and ids`() {
        fun dev(name: String, bus: Int, num: Int, vid: String, pid: String, serial: String?) = File(tmp.root, name).apply {
            mkdirs()
            File(this, "busnum").writeText("$bus\n"); File(this, "devnum").writeText("$num\n")
            File(this, "idVendor").writeText("$vid\n"); File(this, "idProduct").writeText("$pid\n")
            serial?.let { File(this, "serial").writeText("$it\n") }
        }
        dev("usb1", 1, 1, "1d6b", "0002", "xhci-hcd.0.auto")
        dev("1-1", 1, 4, "1782", "4001", "0123456789ABCDEF")
        dev("2-1", 2, 4, "1782", "4001", "OTHER")

        assertThat(UsbIdentity.sysfsSerial("/dev/bus/usb/001/004", 0x1782, 0x4001, tmp.root)).isEqualTo("0123456789ABCDEF")
        assertThat(UsbIdentity.sysfsSerial("/dev/bus/usb/001/004", 0x1234, 0x4001, tmp.root)).isNull()
        assertThat(UsbIdentity.sysfsSerial("/dev/bus/usb/003/004", 0x1782, 0x4001, tmp.root)).isNull()
        assertThat(UsbIdentity.sysfsSerial(null, 0x1782, 0x4001, File(tmp.root, "missing"))).isNull()
    }

    private val procNet = """
          sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
           0: 00000000:15B3 00000000:0000 0A 00000000:00000000 00:00000000 00000000  2000        0 1 1 0 100 0 0 10 0
           1: 0100007F:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 2 1 0 100 0 0 10 0
           2: 7200A8C0:15B3 E600A8C0:D431 01 00000000:00000000 02:00000000 00000000  2000        0 3 1 0 20 4 30 10 -1
           3: 0100007F:15B3 0100007F:A000 01 00000000:00000000 02:00000000 00000000  2000        0 4 1 0 20 4 30 10 -1
           4: 0100007F:1F90 0100007F:B000 01 00000000:00000000 02:00000000 00000000     0        0 5 1 0 20 4 30 10 -1
          sl  local_address                         remote_address                        st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
           0: 0000000000000000FFFF00007200A8C0:9C41 0000000000000000FFFF00000500A8C0:E001 01 00000000:00000000 00:00000000 00000000  2000        0 6 1 0 20 4 30 10 -1
           1: 00000000000000000000000000000000:9C41 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000  2000        0 7 1 0 100 0 0 10 0
    """.trimIndent()

    @Test fun `adb sessions are established non-loopback connections to adbd's ports`() {
        val sockets = ProcNetTcp.parse(procNet)
        assertThat(sockets).hasSize(7)
        // 5555 and adbd's wireless-debugging port 40001 count; port 8080 of a root daemon does not.
        assertThat(ProcNetTcp.adbSessions(sockets)).containsExactly("192.168.0.230:54321", "192.168.0.5:57345")
    }

    @Test fun `ipv6 addresses are decoded`() {
        assertThat(ProcNetTcp.ip("00000000000000000000000001000000"))
            .isEqualTo("0:0:0:0:0:0:0:1")
        assertThat(ProcNetTcp.ip("B80D0120000000000000000001000000")).isEqualTo("2001:db8:0:0:0:0:0:1")
    }

    @Test fun `a session is reported after two polls and its end once`() {
        val t = AdbMonitor.TcpTracker(emptySet())
        assertThat(t.update(setOf("a:1")).connected).isEmpty() // a scan that never returns is not reported
        assertThat(t.update(setOf("a:1")).connected).containsExactly("a:1")
        assertThat(t.update(setOf("a:1")).connected).isEmpty()
        assertThat(t.update(emptySet()).disconnected).containsExactly("a:1")
        assertThat(t.update(emptySet()).disconnected).isEmpty()
        assertThat(t.update(setOf("b:2")).connected).isEmpty()
        assertThat(t.update(emptySet()).disconnected).isEmpty()
    }

    @Test fun `a session already reported before an app restart is not reported again`() {
        val t = AdbMonitor.TcpTracker(setOf("a:1"))
        t.update(setOf("a:1")); val c = t.update(setOf("a:1"))
        assertThat(c.connected).isEmpty()
        assertThat(t.update(emptySet()).disconnected).containsExactly("a:1")
    }
}
