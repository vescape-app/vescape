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
        val writes = mutableListOf<ByteArray>()

        override fun connect(listener: ExternalBatteryTransportListener) { connects += 1 }
        override fun write(payload: ByteArray) { writes += payload }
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
    private val link = ExternalBatteryLink(
        FakeDriver, transport, scheduler, { scheduler.currentTimeMs }, { changes += 1 },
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
    fun `retries back off to a minute and start retries at once`() {
        link.start()
        for (delayMs in listOf(5_000L, 10_000L, 20_000L, 40_000L, 60_000L, 60_000L)) {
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
}
