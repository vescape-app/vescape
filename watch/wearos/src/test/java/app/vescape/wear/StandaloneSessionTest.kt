package app.vescape.wear

import app.vescape.core.connection.BoardPhase
import app.vescape.core.connection.SessionTransport
import app.vescape.core.connection.SessionTransportListener
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.protocol.COMM_CUSTOM_APP_DATA
import app.vescape.core.protocol.COMM_FW_VERSION
import app.vescape.core.protocol.REFLOAT_GET_ALLDATA
import app.vescape.core.protocol.REFLOAT_GET_INFO
import app.vescape.core.protocol.REFLOAT_LIGHTS_CONTROL
import app.vescape.core.protocol.REFLOAT_MAGIC
import app.vescape.core.protocol.RefloatTelemetry
import app.vescape.core.protocol.VescPacketCodec
import app.vescape.core.protocol.parseFwVersion
import app.vescape.core.runtime.LinkIdentity
import app.vescape.core.runtime.TestScheduler
import app.vescape.core.standalone.StandaloneAlertRule
import app.vescape.core.standalone.StandaloneBoard
import app.vescape.core.standalone.StandaloneSettings
import app.vescape.core.warnings.BoardWarningKind
import app.vescape.core.warnings.BoardWarningSeverity
import expo.modules.vescapecore.reconnect.ReconnectBlePort
import expo.modules.vescapecore.reconnect.ReconnectScanMatch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private const val BLE_ID = "AA:BB:CC:DD:EE:01"
private const val PACKAGE_VERSION = "Float/Refloat 1.3"
private const val ENGAGED_STATE = 1

class StandaloneSessionTest {
    private val scheduler = TestScheduler()
    private val transport = FakeTransport()
    private val events = RecordingListener()
    private val output = RecordingOutput()
    private val firmwareReply =
        byteArrayOf(COMM_FW_VERSION.toByte(), 6, 5, '6'.code.toByte(), '0'.code.toByte(), 0) + ByteArray(15)

    private fun session(rules: List<StandaloneAlertRule> = emptyList()) = StandaloneSession(
        board = StandaloneBoard(
            id = "board",
            name = "Board",
            bleId = BLE_ID,
            transport = BoardTransport.Direct,
            linkIdentity = LinkIdentity(
                linkVersion = LinkIdentity.CURRENT_LINK_VERSION,
                hasBms = false,
                firmware = parseFwVersion(firmwareReply),
                refloatVersion = PACKAGE_VERSION,
                refloatBaseVersion = LinkIdentity.normalizeRefloatBaseVersion(PACKAGE_VERSION),
            ),
            alertRules = rules,
        ),
        bleId = BLE_ID,
        settings = StandaloneSettings(),
        scheduler = scheduler,
        openTransport = { transport.also { fake -> fake.listener = it } },
        reconnectPort = FindingScanner(scheduler),
        alerts = WristAlerts(scheduler, { scheduler.currentTimeMs }, output),
        listener = events,
        elapsedMs = { scheduler.currentTimeMs },
        nowMs = { scheduler.currentTimeMs },
    )

    private fun linkUp() {
        transport.listener.onTransportConnected()
        transport.listener.onTransportSubscribing()
        transport.listener.onTransportReady()
    }

    private fun receive(payload: ByteArray) = transport.listener.onTransportBytes(VescPacketCodec.encode(payload))

    private fun telemetry(state: Int = ENGAGED_STATE, dutyPercent: Int = 0) = ByteArray(42).also {
        it[0] = COMM_CUSTOM_APP_DATA.toByte()
        it[1] = REFLOAT_MAGIC.toByte()
        it[2] = REFLOAT_GET_ALLDATA.toByte()
        it[3] = 2
        it[10] = state.toByte()
        it[33] = (128 + dutyPercent).toByte()
    }

    private fun ride(session: StandaloneSession) {
        session.start()
        linkUp()
        receive(telemetry())
    }

    @Test
    fun `poll cadence follows the wrist and idle pause without exceeding the configured rate`() {
        assertEquals(100L, standalonePollIntervalMs(WakeLevel.ACTIVE, idlePaused = false, configuredHz = 20))
        assertEquals(250L, standalonePollIntervalMs(WakeLevel.AMBIENT, idlePaused = false, configuredHz = 20))
        assertEquals(250L, standalonePollIntervalMs(WakeLevel.ASLEEP, idlePaused = false, configuredHz = 20))
        assertEquals(1_000L, standalonePollIntervalMs(WakeLevel.ACTIVE, idlePaused = true, configuredHz = 20))
        assertEquals(200L, standalonePollIntervalMs(WakeLevel.ACTIVE, idlePaused = false, configuredHz = 5))
    }

    @Test
    fun `a trusted link reads the lights and lets the wrist switch them`() {
        val session = session()
        ride(session)
        assertEquals(BoardPhase.Connected, session.phase)
        session.setLights(LightSwitch.LEDS, true)
        scheduler.advance(0)
        assertEquals(0, transport.sent.count(::isLights))
        assertFalse(events.lights.any { it.lightsControllable })

        receive(firmwareReply)
        transport.sent.clear()
        receive(byteArrayOf(COMM_CUSTOM_APP_DATA.toByte(), REFLOAT_MAGIC.toByte(), REFLOAT_GET_INFO.toByte(), 13, 0, 0))

        assertTrue(events.lights.last().lightsControllable)
        assertEquals(1, transport.sent.count(::isLights))
        receive(lightsReply(0))
        assertEquals(false, events.lights.last().lightsEnabled)

        transport.sent.clear()
        session.setLights(LightSwitch.LEDS, true)
        scheduler.advance(0)
        assertEquals(1, transport.sent.count(::isLights))
        receive(lightsReply(1))
        assertEquals(true, events.lights.last().lightsEnabled)
        assertEquals(false, events.lights.last().headlightsEnabled)
        session.end()
    }

    @Test
    fun `saved alert rules reach the wrist`() {
        val session = session(
            listOf(StandaloneAlertRule(id = "duty", controlId = "duty", threshold = 80.0, spec = "alert:critical")),
        )
        ride(session)
        assertTrue(output.patterns.isEmpty())
        receive(telemetry(dutyPercent = 85))
        assertEquals(listOf(WristPattern.CRITICAL), output.patterns)
        assertEquals(listOf("severity.critical"), output.clips)
        session.end()
    }

    @Test
    fun `a dropped link warns the wrist and reconnects`() {
        val session = session()
        ride(session)
        transport.listener.onTransportDisconnected(intentional = false, status = 8, message = "lost")
        scheduler.advance(20_000)
        assertEquals(listOf(WristPattern.CONNECTION_LOST), output.patterns)
        assertTrue(transport.connections.size > 1)

        linkUp()
        receive(telemetry())
        assertEquals(BoardPhase.Connected, session.phase)
        assertTrue(events.gaveUp.isEmpty())
        session.end()
    }

    @Test
    fun `gives up on a Board that never answers or never returns`() {
        val session = session()
        session.start()
        scheduler.advance(STANDALONE_FIRST_CONNECT_GIVE_UP_MS)
        assertEquals(listOf(false), events.gaveUp)
        assertTrue(transport.released)
        assertEquals(0, scheduler.pendingCount)
    }

    @Test
    fun `a lost Board gets a longer window before the ride ends`() {
        val session = session()
        ride(session)
        transport.listener.onTransportDisconnected(intentional = false, status = 8, message = "lost")
        scheduler.advance(STANDALONE_RECONNECT_GIVE_UP_MS - 1)
        assertTrue(events.gaveUp.isEmpty())
        scheduler.advance(1)
        assertEquals(listOf(true), events.gaveUp)
    }

    @Test
    fun `ending releases the link once and stops all traffic`() {
        val session = session()
        ride(session)
        session.end()
        session.end()
        assertTrue(transport.released)
        assertEquals(1, transport.intentionalDisconnects)
        transport.sent.clear()
        transport.listener.onTransportDisconnected(intentional = false, status = 0, message = null)
        scheduler.advance(60_000)
        assertTrue(transport.sent.isEmpty())
        assertEquals(1, transport.connections.size)
        assertTrue(output.patterns.isEmpty())
    }

    private fun isLights(payload: ByteArray) =
        payload.size > 2 && payload[1] == REFLOAT_MAGIC.toByte() && payload[2] == REFLOAT_LIGHTS_CONTROL.toByte()

    private fun lightsReply(bits: Int) =
        byteArrayOf(COMM_CUSTOM_APP_DATA.toByte(), REFLOAT_MAGIC.toByte(), REFLOAT_LIGHTS_CONTROL.toByte(), bits.toByte())

    private class FindingScanner(private val scheduler: TestScheduler) : ReconnectBlePort {
        override fun hasScanner() = true
        override fun startScan(
            targetId: String,
            onFound: (ReconnectScanMatch) -> Unit,
            onFailed: (errorCode: Int) -> Unit,
        ): Boolean {
            scheduler.post { onFound(ReconnectScanMatch(targetId, rssi = null)) }
            return true
        }
        override fun stopScan() = Unit
    }

    private class FakeTransport : SessionTransport {
        lateinit var listener: SessionTransportListener
        val connections = mutableListOf<String>()
        val sent = mutableListOf<ByteArray>()
        var intentionalDisconnects = 0
        val released: Boolean get() = intentionalDisconnects > 0

        override fun connect(deviceId: String) { connections += deviceId }
        override fun disconnect(intentional: Boolean) { if (intentional) intentionalDisconnects += 1 }
        override fun sendPayload(payload: ByteArray, tag: String?): Boolean = sent.add(payload)
        override fun sendRemoteInput(payload: ByteArray, urgent: Boolean): Boolean = false
    }

    private class RecordingOutput : WristAlertOutput {
        val clips = mutableListOf<String>()
        val patterns = mutableListOf<WristPattern>()
        override fun playClip(slot: String) { clips += slot }
        override fun vibratePattern(pattern: WristPattern) { patterns += pattern }
        override fun vibratePulse(step: WristGeigerStep) = Unit
    }

    private class RecordingListener : StandaloneSessionListener {
        val lights = mutableListOf<WatchBoardLights>()
        val gaveUp = mutableListOf<Boolean>()
        override fun onPhaseChanged(phase: BoardPhase) = Unit
        override fun onTelemetry(telemetry: RefloatTelemetry, batteryPercent: Double?) = Unit
        override fun onFaultObserved(faultCode: Int?, telemetry: RefloatTelemetry) = Unit
        override fun onBoardWarning(kind: BoardWarningKind, severity: BoardWarningSeverity, payloadJson: String) = Unit
        override fun onLightsChanged(lights: WatchBoardLights) { this.lights += lights }
        override fun onDiagnostic(eventName: String) = Unit
        override fun onGaveUp(everConnected: Boolean) { gaveUp += everConnected }
    }
}
