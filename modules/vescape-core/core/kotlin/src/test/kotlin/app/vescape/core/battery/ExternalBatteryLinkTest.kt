package app.vescape.core.battery

import app.vescape.core.runtime.TestScheduler
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** @parity /modules/vescape-core/core/swift/battery/ExternalBatteryLinkTests.swift */
class ExternalBatteryLinkTest {
    private class FakeTransport : ExternalBatteryTransport {
        var connects = 0
        var disconnects = 0
        var rssiReads = 0
        val writes = mutableListOf<ByteArray>()

        override fun connect(listener: ExternalBatteryTransportListener) { connects += 1 }
        override fun write(payload: ByteArray) { writes += payload }
        override fun readRssi() { rssiReads += 1 }
        override fun disconnect() { disconnects += 1 }
    }

    private object FakeDriver : BmsDriver by SsbmsDriver {
        override val pollIntervalMs = 1_000L
        override val replyTimeoutMs = 1_500L

        override fun newReader() = object : BmsReader {
            override fun nextRequest() = byteArrayOf(1)
            override fun receive(chunk: ByteArray): BmsReply? = when (chunk.single().toInt()) {
                0 -> null
                1 -> BmsReply.RequestNext
                else -> BmsReply.Cells(listOf(chunk.single() / 10.0))
            }
        }
    }

    private val scheduler = TestScheduler()
    private val transport = FakeTransport()
    private var changes = 0
    private var boardConnected = false
    private val log = mutableListOf<Pair<String, Map<String, Any?>>>()
    private val link = ExternalBatteryLink(
        FakeDriver,
        transport,
        scheduler,
        { scheduler.currentTimeMs },
        { boardConnected },
        { eventName, properties -> log += eventName to properties },
        { changes += 1 },
    )

    private fun goLive() {
        link.start()
        link.onTransportReady()
        link.onTransportBytes(byteArrayOf(41))
    }

    @Test
    fun `polls at the driver interval after each reading`() {
        goLive()
        assertEquals(ExternalBatteryPhase.LIVE, link.phase)
        assertEquals(BatteryReading(0, listOf(4.1)), link.reading)
        assertEquals(1, transport.writes.size)

        scheduler.advance(1_000)
        assertEquals(2, transport.writes.size)
        link.onTransportBytes(byteArrayOf(40))
        assertEquals(BatteryReading(1_000, listOf(4.0)), link.reading)
    }

    @Test
    fun `asks again immediately when the driver needs another request`() {
        link.start()
        link.onTransportReady()
        link.onTransportBytes(byteArrayOf(1))
        assertEquals(2, transport.writes.size)
        assertEquals(ExternalBatteryPhase.CONNECTING, link.phase)
    }

    @Test
    fun `a quiet battery goes stale, keeps its last reading and reconnects`() {
        goLive()
        scheduler.advance(1_000 + 3 * 1_500)
        assertEquals(ExternalBatteryPhase.CONNECTING, link.phase)
        assertEquals(ExternalBatteryError.TIMEOUT, link.error)
        assertEquals(listOf(4.1), link.reading?.cellVoltages)
        assertEquals(1, transport.connects)

        scheduler.advance(5_000)
        assertEquals(2, transport.connects)
        link.onTransportReady()
        link.onTransportBytes(byteArrayOf(39))
        assertEquals(ExternalBatteryPhase.LIVE, link.phase)
        assertNull(link.error)
    }

    @Test
    fun `setup that never becomes ready times out`() {
        link.start()
        scheduler.advance(20_000)
        assertEquals(ExternalBatteryError.TIMEOUT, link.error)
        scheduler.advance(5_000)
        assertEquals(2, transport.connects)
    }

    @Test
    fun `a missing battery or Bluetooth being off never uses quick retries`() {
        link.start()
        scheduler.advance(20_000)
        scheduler.advance(4_999)
        assertEquals(1, transport.connects)
        scheduler.advance(1)
        assertEquals(2, transport.connects)
        link.onTransportClosed(ExternalBatteryError.BLUETOOTH_UNAVAILABLE)
        assertEquals(ExternalBatteryError.BLUETOOTH_UNAVAILABLE, link.error)
        scheduler.advance(9_999)
        assertEquals(2, transport.connects)
    }

    @Test
    fun `reports an error only once quick retries are used up`() {
        link.start()
        repeat(5) {
            link.onTransportClosed(ExternalBatteryError.CONNECT_FAILED)
            assertNull(link.error)
            scheduler.advance(1_000)
        }
        link.onTransportClosed(ExternalBatteryError.CONNECT_FAILED)
        assertEquals(ExternalBatteryError.CONNECT_FAILED, link.error)
        scheduler.advance(5_000)
        assertEquals(ExternalBatteryError.CONNECT_FAILED, link.error)

        link.onTransportClosed(ExternalBatteryError.CONNECT_FAILED)
        link.start()
        assertNull(link.error)
    }

    @Test
    fun `waits at most ten seconds while the board is connected, unless the battery never answers`() {
        boardConnected = true
        link.start()
        for (delayMs in List(5) { 1_000L } + listOf(5_000L, 10_000L, 10_000L, 10_000L)) {
            val before = transport.connects
            link.onTransportClosed(ExternalBatteryError.CONNECT_FAILED)
            scheduler.advance(delayMs - 1)
            assertEquals(before, transport.connects)
            scheduler.advance(1)
            assertEquals(before + 1, transport.connects)
        }
        val before = transport.connects
        scheduler.advance(20_000 + 59_999)
        assertEquals(before, transport.connects)
        scheduler.advance(1)
        assertEquals(before + 1, transport.connects)
    }

    @Test
    fun `a battery that keeps refusing near its board falls back to long waits`() {
        boardConnected = true
        link.start()
        for (delayMs in List(5) { 1_000L } + listOf(5_000L) + List(5) { 10_000L }) {
            link.onTransportClosed(ExternalBatteryError.CONNECT_FAILED)
            scheduler.advance(delayMs)
        }
        val before = transport.connects
        link.onTransportClosed(ExternalBatteryError.CONNECT_FAILED)
        scheduler.advance(59_999)
        assertEquals(before, transport.connects)
        scheduler.advance(1)
        assertEquals(before + 1, transport.connects)
    }

    @Test
    fun `a reading restores quick retries`() {
        link.start()
        repeat(6) {
            link.onTransportClosed(ExternalBatteryError.CONNECT_FAILED)
            scheduler.advance(5_000)
        }
        link.onTransportReady()
        link.onTransportBytes(byteArrayOf(41))
        val before = transport.connects
        link.onTransportClosed(ExternalBatteryError.DISCONNECTED)
        scheduler.advance(1_000)
        assertEquals(before + 1, transport.connects)
    }

    @Test
    fun `reads signal strength with each request and forgets it when the connection ends`() {
        link.start()
        link.onTransportRssi(-40)
        assertNull(link.rssi)
        link.onTransportReady()
        assertEquals(1, transport.rssiReads)
        link.onTransportRssi(-79)
        link.onTransportRssi(127)
        link.onTransportBytes(byteArrayOf(41))
        assertEquals(-79, link.rssi)
        assertEquals(-79, log.last().second["rssi"])

        link.onTransportClosed(ExternalBatteryError.DISCONNECTED)
        assertNull(link.rssi)
        assertEquals(-79, log.last().second["rssi"])
        scheduler.advance(999)
        assertEquals(1, transport.rssiReads)
    }

    @Test
    fun `retries quickly, backs off to a minute and start retries at once`() {
        link.start()
        for (delayMs in List(5) { 1_000L } + listOf(5_000L, 10_000L, 20_000L, 40_000L, 60_000L, 60_000L)) {
            val before = transport.connects
            link.onTransportClosed(ExternalBatteryError.CONNECT_FAILED)
            scheduler.advance(delayMs - 1)
            assertEquals(before, transport.connects)
            scheduler.advance(1)
            assertEquals(before + 1, transport.connects)
        }
        link.onTransportClosed(ExternalBatteryError.CONNECT_FAILED)
        val before = transport.connects
        link.start()
        assertEquals(before + 1, transport.connects)
        link.start()
        assertEquals(before + 1, transport.connects)
    }

    @Test
    fun `stop cancels everything and ignores late callbacks`() {
        goLive()
        link.stop()
        val changesAtStop = changes
        link.onTransportReady()
        link.onTransportBytes(byteArrayOf(42))
        link.onTransportClosed(ExternalBatteryError.DISCONNECTED)
        scheduler.advance(120_000)

        assertEquals(ExternalBatteryPhase.IDLE, link.phase)
        assertNotNull(link.reading)
        assertEquals(1, transport.connects)
        assertEquals(1, transport.writes.size)
        assertEquals(changesAtStop, changes)
    }

    private fun frames() = log.filter { it.first == "external_battery_frame" }

    @Test
    fun `logs frames up to a limit and again after a missed reply`() {
        goLive()
        assertEquals(listOf("tx" to "01", "rx" to "29"), frames().map { it.second["phase"] to it.second["message"] })

        repeat(100) {
            scheduler.advance(1_000)
            link.onTransportBytes(byteArrayOf(41))
        }
        assertEquals(60, frames().size)

        scheduler.advance(1_000 + 1_500)
        assertEquals("external_battery_reply_missed", log[log.size - 2].first)
        assertEquals(61, frames().size)
    }

    @Test
    fun `logs why a connection failed`() {
        link.start()
        link.onTransportReady()
        scheduler.advance(4_500)

        val (eventName, properties) = log.last()
        assertEquals("external_battery_failed", eventName)
        assertEquals("timeout", properties["message"])
        assertEquals(true, properties["subscribed"])
        assertEquals(false, properties["setup_complete"])
        assertEquals(4_500L, properties["after_ms"])
    }

    @Test
    fun `scan log names each device once and hides addresses of ignored ones`() {
        val scan = ExternalBatteryScanLog { eventName, properties -> log += eventName to properties }
        scan.started()
        repeat(2) { scan.found("AA", "SSBMS-1", emptyList(), -50, "ssbms") }
        scan.found("BB", "Headphones", emptyList(), -60, null)
        scan.found("CC", null, emptyList(), -70, null)
        scan.stopped()
        scan.found("DD", "Late", emptyList(), -50, null)

        val devices = log.filter { it.first == "external_battery_scan_device" }.map { it.second }
        assertEquals(listOf("SSBMS-1" to "AA", "Headphones" to null), devices.map { it["message"] to it["ble_id"] })
    }
}
