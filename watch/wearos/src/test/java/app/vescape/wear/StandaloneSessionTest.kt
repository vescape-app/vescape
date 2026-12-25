package app.vescape.wear

import app.vescape.core.connection.BoardPhase
import app.vescape.core.connection.BoardSessionEngine
import app.vescape.core.connection.SessionTransportListener
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.protocol.COMM_CUSTOM_APP_DATA
import app.vescape.core.protocol.COMM_FORWARD_CAN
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
private const val CAN_ID = 7

class StandaloneSessionTest {
    private val scheduler = TestScheduler()
    private val transport = FakeTransport()
    private val events = RecordingListener()
    private val output = RecordingOutput()
    private val firmwareReply =
        byteArrayOf(COMM_FW_VERSION.toByte(), 6, 5, '6'.code.toByte(), '0'.code.toByte(), 0) + ByteArray(15)
    private val infoReply =
        byteArrayOf(COMM_CUSTOM_APP_DATA.toByte(), REFLOAT_MAGIC.toByte(), REFLOAT_GET_INFO.toByte(), 13, 0, 0)

    private fun session(
        rules: List<StandaloneAlertRule> = emptyList(),
        boardTransport: BoardTransport = BoardTransport.Direct,
        settings: StandaloneSettings = StandaloneSettings(),
    ) = StandaloneSession(
        board = StandaloneBoard(
            id = "board",
            name = "Board",
            bleId = BLE_ID,
            transport = boardTransport,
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
        settings = settings,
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
    fun `a lowered wrist gets the first frame at once and then every five seconds`() {
        assertTrue(standaloneFrameDue(WakeLevel.ASLEEP, lastShownAtMs = null, nowMs = 1_000))
        assertFalse(standaloneFrameDue(WakeLevel.ASLEEP, lastShownAtMs = 1_000, nowMs = 5_999))
        assertTrue(standaloneFrameDue(WakeLevel.AMBIENT, lastShownAtMs = 1_000, nowMs = 6_000))
        assertTrue(standaloneFrameDue(WakeLevel.ACTIVE, lastShownAtMs = 1_000, nowMs = 1_100))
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
        receive(infoReply)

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
        assertEquals(1, transport.releases.size)
        transport.sent.clear()
        transport.listener.onTransportDisconnected(intentional = false, status = 0, message = null)
        scheduler.advance(60_000)
        assertTrue(transport.sent.isEmpty())
        assertEquals(1, transport.connections.size)
        assertTrue(output.patterns.isEmpty())
    }

    @Test
    fun `N5 link release is reported only after the transport let the Board go`() {
        val session = session()
        ride(session)
        session.end()
        var released = 0
        session.whenLinkReleased { released += 1 }
        assertEquals(0, released)

        transport.releases.single()()
        assertEquals(1, released)
        session.whenLinkReleased { released += 1 }
        assertEquals(2, released)
    }

    @Test
    fun `a fault stops the Geiger even with fault collection off, until readings return`() {
        val rule = StandaloneAlertRule(id = "duty", controlId = "duty", threshold = 50.0, thresholdMax = 90.0, spec = "geiger:mid")
        val session = session(listOf(rule), settings = StandaloneSettings(vescFaultCollectionEnabled = false))
        ride(session)
        receive(telemetry(dutyPercent = 85))
        assertTrue(output.clips.isNotEmpty())

        receive(byteArrayOf(COMM_CUSTOM_APP_DATA.toByte(), REFLOAT_MAGIC.toByte(), REFLOAT_GET_ALLDATA.toByte(), 69, 5))
        val clips = output.clips.size
        val pulses = output.pulses
        scheduler.advance(3_000)
        assertEquals(clips, output.clips.size)
        assertEquals(pulses, output.pulses)

        receive(telemetry(dutyPercent = 85))
        assertTrue(output.clips.size > clips)
        session.end()
    }

    @Test
    fun `readings that stop arriving silence the Geiger`() {
        val rule = StandaloneAlertRule(id = "duty", controlId = "duty", threshold = 50.0, thresholdMax = 90.0, spec = "geiger:mid")
        val session = session(listOf(rule))
        ride(session)
        receive(telemetry(dutyPercent = 85))
        scheduler.advance(BoardSessionEngine.TELEMETRY_STALE_MS)
        val clips = output.clips.size
        scheduler.advance(2_000)
        assertEquals(clips, output.clips.size)
        session.end()
    }

    @Test
    fun `a connect that throws ends the attempt and leaves nothing running`() {
        for (error in listOf(IllegalArgumentException("bad address"), NullPointerException(), SecurityException("denied"))) {
            events.gaveUp.clear()
            events.failures.clear()
            transport.connectError = error
            session().start()
            assertEquals(listOf(false), events.gaveUp)
            assertEquals(listOf<Throwable>(error), events.failures)
            assertEquals(0, scheduler.pendingCount)
        }
    }

    @Test
    fun `a reconnect that throws ends the ride`() {
        val session = session()
        ride(session)
        transport.connectError = IllegalArgumentException("bad address")
        transport.listener.onTransportDisconnected(intentional = false, status = 8, message = "lost")
        scheduler.advance(20_000)
        assertEquals(listOf(true), events.gaveUp)
        assertTrue(transport.released)
        assertEquals(0, scheduler.pendingCount)
    }

    @Test
    fun `a Board behind CAN gets framed polls and lights commands and only its own replies count`() {
        val can = BoardTransport.Can(CAN_ID)
        val session = session(boardTransport = can)
        ride(session)
        assertEquals(BoardPhase.Connected, session.phase)
        receive(can.frame(firmwareReply))
        receive(can.frame(infoReply))
        assertTrue(events.lights.last().lightsControllable)
        assertTrue(transport.sent.isNotEmpty())
        assertTrue(transport.sent.all { it[0] == COMM_FORWARD_CAN.toByte() && it[1] == CAN_ID.toByte() })

        receive(BoardTransport.Can(CAN_ID + 1).frame(lightsReply(1)))
        assertEquals(null, events.lights.last().lightsEnabled)
        receive(can.frame(lightsReply(0)))
        assertEquals(false, events.lights.last().lightsEnabled)

        transport.sent.clear()
        session.setLights(LightSwitch.LEDS, true)
        scheduler.advance(0)
        val command = transport.sent.single { isLights(it.copyOfRange(2, it.size)) }
        assertEquals(listOf(COMM_FORWARD_CAN.toByte(), CAN_ID.toByte()), command.take(2))
        receive(can.frame(lightsReply(1)))
        assertEquals(true, events.lights.last().lightsEnabled)
        session.end()
    }

    @Test
    fun `a Board that is not the saved one never takes a lights command`() {
        val session = session()
        ride(session)
        receive(firmwareReply.copyOf().also { it[1] = 5 })
        receive(infoReply)
        receive(lightsReply(0))
        transport.sent.clear()
        session.setLights(LightSwitch.LEDS, true)
        scheduler.advance(0)
        assertEquals(0, transport.sent.count(::isLights))
        assertFalse(events.lights.any { it.lightsControllable })
        assertEquals(BoardPhase.Connected, session.phase)
        session.end()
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

    private class FakeTransport : StandaloneTransport {
        lateinit var listener: SessionTransportListener
        val connections = mutableListOf<String>()
        val sent = mutableListOf<ByteArray>()
        val releases = mutableListOf<() -> Unit>()
        val released: Boolean get() = releases.isNotEmpty()

        var connectError: RuntimeException? = null

        override fun connect(deviceId: String) {
            connections += deviceId
            connectError?.let { throw it }
        }
        override fun disconnect(intentional: Boolean) = Unit
        override fun release(onReleased: () -> Unit) { releases += onReleased }
        override fun sendPayload(payload: ByteArray, tag: String?): Boolean = sent.add(payload)
        override fun sendRemoteInput(payload: ByteArray, urgent: Boolean): Boolean = false
    }

    private class RecordingOutput : WristAlertOutput {
        val clips = mutableListOf<String>()
        val patterns = mutableListOf<WristPattern>()
        override fun playClip(slot: String) { clips += slot }
        override fun vibratePattern(pattern: WristPattern) { patterns += pattern }
        var pulses = 0
        override fun vibratePulse(step: WristGeigerStep) { pulses += 1 }
    }

    @Test
    fun `session surfaces board ready, idle pause, connection lost, and odometer callbacks`() {
        val session = session()
        ride(session)
        assertEquals(1, events.boardReadyCount)
        receive(telemetry(state = 0))
        assertEquals(listOf(true), events.idlePauses)
        receive(telemetry(state = ENGAGED_STATE))
        assertEquals(listOf(true, false), events.idlePauses)
        transport.listener.onTransportDisconnected(intentional = false, status = 8, message = "dropped")
        scheduler.advance(1_000)
        assertTrue(events.connectionLostReasons.isNotEmpty())
        session.end()
    }

    private class RecordingListener : StandaloneSessionListener {
        val lights = mutableListOf<WatchBoardLights>()
        val gaveUp = mutableListOf<Boolean>()
        val failures = mutableListOf<Throwable>()
        var boardReadyCount = 0
        val idlePauses = mutableListOf<Boolean>()
        val connectionLostReasons = mutableListOf<String>()
        val odometers = mutableListOf<Double>()
        override fun onPhaseChanged(phase: BoardPhase) = Unit
        override fun onBoardReady() { boardReadyCount += 1 }
        override fun onTelemetry(telemetry: RefloatTelemetry, batteryPercent: Double?) = Unit
        override fun onOdometer(meters: Double) { odometers += meters }
        override fun onIdlePauseChanged(paused: Boolean) { idlePauses += paused }
        override fun onConnectionLost(lastTelemetryAtMs: Long?, reason: String) { connectionLostReasons += reason }
        override fun onFaultObserved(faultCode: Int?, telemetry: RefloatTelemetry) = Unit
        override fun onBoardWarning(kind: BoardWarningKind, severity: BoardWarningSeverity, payloadJson: String) = Unit
        override fun onLightsChanged(lights: WatchBoardLights) { this.lights += lights }
        override fun onDiagnostic(eventName: String) = Unit
        override fun onFailure(site: String, error: Throwable) { failures += error }
        override fun onGaveUp(everConnected: Boolean) { gaveUp += everConnected }
    }
}
