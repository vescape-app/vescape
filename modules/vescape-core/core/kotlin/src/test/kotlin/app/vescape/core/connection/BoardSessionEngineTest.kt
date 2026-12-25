package app.vescape.core.connection

import app.vescape.core.protocol.BmsTelemetry
import app.vescape.core.protocol.BoardLightsState
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.protocol.COMM_CUSTOM_APP_DATA
import app.vescape.core.protocol.COMM_FORWARD_CAN
import app.vescape.core.protocol.COMM_FW_VERSION
import app.vescape.core.protocol.REFLOAT_GET_ALLDATA
import app.vescape.core.protocol.REFLOAT_MAGIC
import app.vescape.core.protocol.RefloatTelemetry
import app.vescape.core.protocol.VescPacketCodec
import app.vescape.core.runtime.BoardSession
import app.vescape.core.runtime.LinkIdentity
import app.vescape.core.runtime.LinkIntegrity
import app.vescape.core.runtime.TestScheduler
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** @parity /modules/vescape-core/core/swift/connection/BoardSessionEngineTests.swift */
class BoardSessionEngineTest {
    private val scheduler = TestScheduler()
    private val host = RecordingHost()
    private val transport = FakeTransport()
    private val engine = BoardSessionEngine(scheduler, host, diagnostics = { name, _ -> host.diagnostics += name }, nowMs = { scheduler.currentTimeMs })

    private fun begin() {
        engine.beginSession(
            BoardSessionSpec(
                transport = BoardTransport.Direct,
                hasBms = false,
                linkIdentity = LinkIdentity(LinkIdentity.CURRENT_LINK_VERSION, false, null, null, null),
                connectTimeoutMs = CONNECT_TIMEOUT_MS,
            ),
            transport,
        )
        engine.connect(DEVICE_ID)
    }

    private fun linkReady() {
        assertTrue(engine.onTransportConnected())
        assertTrue(engine.onTransportSubscribing())
        assertTrue(engine.onTransportReady())
        assertTrue(engine.startPolling(POLL_INTERVAL_MS))
    }

    private fun receiveTelemetry() {
        val payload = ByteArray(42)
        payload[0] = COMM_CUSTOM_APP_DATA.toByte()
        payload[1] = REFLOAT_MAGIC.toByte()
        payload[2] = REFLOAT_GET_ALLDATA.toByte()
        payload[3] = 2
        engine.onTransportBytes(VescPacketCodec.encode(payload))
    }

    @Test
    fun `connect walks the handshake phases and reaches Connected on the first frame`() {
        begin()
        linkReady()
        assertEquals(BoardPhase.WaitingForTelemetry, engine.phase)
        receiveTelemetry()

        assertEquals(BoardPhase.Connected, engine.phase)
        assertEquals(listOf(DEVICE_ID), transport.connections)
        assertEquals(
            listOf("Discovering", "Subscribing", "WaitingForTelemetry", "ready", "Connected", "telemetry"),
            host.events,
        )
        assertEquals(
            listOf("ble_connect_started", "gatt_connected", "gatt_subscribing", "gatt_ready", "telemetry_polling_started", "board_ready"),
            host.diagnostics,
        )
    }

    @Test
    fun `initial connect times out after the spec timeout`() {
        begin()
        scheduler.advance(CONNECT_TIMEOUT_MS - 1)
        assertTrue(host.connectTimeouts.isEmpty())
        scheduler.advance(1)
        assertEquals(listOf(BoardPhase.Connecting to CONNECT_TIMEOUT_MS), host.connectTimeouts)
    }

    @Test
    fun `stalled handshakes widen the deadline until the board is ready`() {
        begin()
        for (deadlineMs in listOf(2_000L, 4_000L, 6_000L, 6_000L)) {
            engine.enterReconnecting()
            assertTrue(engine.onTransportConnected())
            scheduler.advance(deadlineMs - 1)
            val before = host.connectTimeouts.size
            scheduler.advance(1)
            assertEquals(before + 1, host.connectTimeouts.size)
            assertEquals(BoardPhase.Discovering to deadlineMs, host.connectTimeouts.last())
        }
        engine.enterReconnecting()
        linkReady()
        receiveTelemetry()
        engine.enterReconnecting()
        engine.onTransportConnected()
        scheduler.advance(2_000)
        assertEquals(BoardPhase.Discovering to 2_000L, host.connectTimeouts.last())
    }

    @Test
    fun `board ready timeout scales with reconnect attempts and resets on telemetry`() {
        begin()
        linkReady()
        scheduler.advance(3_999)
        assertTrue(host.readyTimeouts.isEmpty())
        scheduler.advance(1)
        assertEquals(listOf(4_000L), host.readyTimeouts)

        engine.enterReconnecting()
        linkReady()
        scheduler.advance(6_000)
        assertEquals(listOf(4_000L, 6_000L), host.readyTimeouts)

        receiveTelemetry()
        engine.enterReconnecting()
        linkReady()
        scheduler.advance(6_000)
        assertEquals(listOf(4_000L, 6_000L, 6_000L), host.readyTimeouts)
    }

    @Test
    fun `telemetry loss moves Connected to Stale and fresh frames recover`() {
        begin()
        linkReady()
        receiveTelemetry()
        scheduler.advance(BoardSessionEngine.TELEMETRY_STALE_MS - 1)
        receiveTelemetry()
        scheduler.advance(BoardSessionEngine.TELEMETRY_STALE_MS - 1)
        assertEquals(BoardPhase.Connected, engine.phase)
        scheduler.advance(1)
        assertEquals(BoardPhase.Stale, engine.phase)
        assertEquals(1, host.staleCount)

        receiveTelemetry()
        assertEquals(BoardPhase.Connected, engine.phase)
    }

    @Test
    fun `paused polling never trips the stale watchdog`() {
        begin()
        linkReady()
        receiveTelemetry()
        engine.stopPolling()
        receiveTelemetry()
        scheduler.advance(BoardSessionEngine.TELEMETRY_STALE_MS * 3)
        assertEquals(BoardPhase.Connected, engine.phase)
        assertEquals(0, host.staleCount)
    }

    @Test
    fun `Stale is announced before the host reconnects`() {
        host.onStale = { engine.enterReconnecting() }
        begin()
        linkReady()
        receiveTelemetry()
        scheduler.advance(BoardSessionEngine.TELEMETRY_STALE_MS)

        assertEquals(BoardPhase.Reconnecting, engine.phase)
        assertTrue(host.events.contains("Stale"))
        assertNull(engine.lastTelemetryAtMs)
    }

    @Test
    fun `frames outside the telemetry phases are ignored`() {
        begin()
        assertTrue(engine.onTransportConnected())
        assertTrue(engine.onTransportSubscribing())
        receiveTelemetry()
        assertTrue(engine.onTransportReady())
        assertTrue(engine.startPolling(POLL_INTERVAL_MS))
        receiveTelemetry()
        assertEquals(BoardPhase.Connected, engine.phase)

        engine.enterReconnecting()
        receiveTelemetry()
        assertEquals(BoardPhase.Reconnecting, engine.phase)
        assertNull(engine.lastTelemetryAtMs)
        assertEquals(1, host.telemetryCount)
    }

    @Test
    fun `ending the session cancels pending link timers`() {
        begin()
        linkReady()
        engine.endSession()
        scheduler.advance(60_000)
        assertTrue(host.readyTimeouts.isEmpty())
        assertTrue(host.connectTimeouts.isEmpty())
        assertEquals(BoardPhase.Idle, engine.phase)
    }

    @Test
    fun `firmware replies emit valid controller ids and skip all zero ids`() {
        begin()
        val uuid = byteArrayOf(0x01, 0x23, 0x45, 0x67, 0x89.toByte(), 0xab.toByte(), 0xcd.toByte(), 0xef.toByte(), 1, 2, 3, 4)
        val direct = byteArrayOf(COMM_FW_VERSION.toByte(), 6, 5, '6'.code.toByte(), '0'.code.toByte(), 0) + uuid + ByteArray(3)
        val zero = byteArrayOf(COMM_FW_VERSION.toByte(), 6, 5, '6'.code.toByte(), '0'.code.toByte(), 0) + ByteArray(15)
        val canForwarded = byteArrayOf(COMM_FORWARD_CAN.toByte(), 84) + direct

        engine.onTransportBytes(VescPacketCodec.encode(zero))
        engine.onTransportBytes(VescPacketCodec.encode(direct))
        engine.onTransportBytes(VescPacketCodec.encode(canForwarded))

        assertEquals(
            listOf("0123456789abcdef01020304", "0123456789abcdef01020304"),
            host.controllerIds,
        )
    }

    private class FakeTransport : SessionTransport {
        val connections = mutableListOf<String>()
        override fun connect(deviceId: String) {
            connections += deviceId
        }
        override fun disconnect(intentional: Boolean) = Unit
        override fun sendPayload(payload: ByteArray, tag: String?): Boolean = true
        override fun sendRemoteInput(payload: ByteArray, urgent: Boolean): Boolean = true
    }

    private class RecordingHost : BoardSessionEngineListener {
        val events = mutableListOf<String>()
        val diagnostics = mutableListOf<String>()
        val connectTimeouts = mutableListOf<Pair<BoardPhase, Long>>()
        val readyTimeouts = mutableListOf<Long>()
        val controllerIds = mutableListOf<String>()
        var staleCount = 0
        var telemetryCount = 0
        var onStale: () -> Unit = {}

        override fun onPhaseChanged(phase: BoardPhase) {
            events += phase.name
        }
        override fun onConnectTimeout(stage: BoardPhase, elapsedMs: Long, timeoutMs: Long) {
            connectTimeouts += stage to timeoutMs
        }
        override fun onBoardReadyTimeout(timeoutMs: Long) {
            readyTimeouts += timeoutMs
        }
        override fun onBoardReady() {
            events += "ready"
        }
        override fun onTelemetryStale(lastTelemetryAtMs: Long?) {
            staleCount += 1
            onStale()
        }
        override fun onTelemetry(frame: RefloatTelemetry, session: BoardSession) {
            telemetryCount += 1
            if (events.lastOrNull() != "telemetry") events += "telemetry"
        }
        override fun onRxChunk(chunk: ByteArray) = Unit
        override fun onFaultFrame(frame: RefloatTelemetry, session: BoardSession) = Unit
        override fun onTelemetryParseFailed(payload: ByteArray) = Unit
        override fun onBms(bms: BmsTelemetry) = Unit
        override fun onFirmwareVersion(version: String) = Unit
        override fun onControllerId(controllerId: String) {
            controllerIds += controllerId
        }
        override fun onOdometer(meters: Double) = Unit
        override fun onLinkIntegrityChanged(integrity: LinkIntegrity) = Unit
        override fun onLightsEcho(lights: BoardLightsState) = Unit
        override fun onConfigPayload(payload: ByteArray) = Unit
        override fun onMcconfPayload(body: ByteArray) = Unit
        override fun onPrintPayload(body: ByteArray) = Unit
    }

    private companion object {
        const val DEVICE_ID = "board"
        const val CONNECT_TIMEOUT_MS = 6_000L
        const val POLL_INTERVAL_MS = 100L
    }
}
