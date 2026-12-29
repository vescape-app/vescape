package expo.modules.vescapecore.connection

import app.vescape.core.alerts.AlertRule
import app.vescape.core.connection.BoardLinkCue
import app.vescape.core.connection.BoardPhase
import app.vescape.core.connection.SessionTransport
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.protocol.COMM_CUSTOM_APP_DATA
import app.vescape.core.protocol.REFLOAT_GET_ALLDATA
import app.vescape.core.protocol.REFLOAT_MAGIC
import app.vescape.core.protocol.VescPacketCodec
import app.vescape.core.runtime.TestScheduler
import expo.modules.vescapecore.alerts.AlertCoordinator
import expo.modules.vescapecore.alerts.AlertFeedbackSink
import expo.modules.vescapecore.alerts.AlertSeverity
import expo.modules.vescapecore.alerts.PlaybackDone
import expo.modules.vescapecore.alerts.VoiceAnnouncement
import expo.modules.vescapecore.database.AppSettings
import expo.modules.vescapecore.database.VescapeDatabase
import expo.modules.vescapecore.reconnect.ReconnectBlePort
import expo.modules.vescapecore.reconnect.ReconnectScanMatch
import expo.modules.vescapecore.service.CoreForegroundService
import expo.modules.vescapecore.service.PendingStart
import expo.modules.vescapecore.service.SessionConfig
import expo.modules.vescapecore.telemetry.AppDataRepository
import expo.modules.vescapecore.telemetry.ProfileStatsRepository
import expo.modules.vescapecore.telemetry.RideHistoryRepository
import expo.modules.vescapecore.telemetry.TelemetryRepository
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class BoardSessionGeigerTest {
    private lateinit var service: CoreForegroundService
    private lateinit var scheduler: TestScheduler
    private lateinit var transport: FakeTransport
    private lateinit var reconnectPort: FakeReconnectPort
    private lateinit var feedback: RecordingAlertFeedback
    private lateinit var controller: BoardSessionController
    private val boardId = "geiger-test-board"
    private val geigerRuleId = "duty-geiger"
    private val singleRuleId = "speed-single"

    @Before
    fun setUp() {
        service = Robolectric.buildService(CoreForegroundService::class.java).get()
        scheduler = TestScheduler()
        transport = FakeTransport()
        reconnectPort = FakeReconnectPort()
        feedback = RecordingAlertFeedback()
        controller = BoardSessionController(
            service = service,
            scheduler = scheduler,
            suppliedTransport = transport,
            suppliedReconnectPort = reconnectPort,
            suppliedAlertFeedback = feedback,
        )
        CoreForegroundService::class.java.getDeclaredField("controller").apply { isAccessible = true }
            .set(service, controller)

        controller.beginSession(
            token = 1L,
            start = PendingStart(
                boardConfig = SessionConfig(
                    appBoardId = boardId,
                    deviceId = "AA:BB:CC:DD:EE:FF",
                    deviceName = "Geiger Test",
                    transport = BoardTransport.Direct,
                    pollIntervalMs = 250L,
                    recordingEnabled = false,
                    autoReconnect = true,
                    batteryConfig = null,
                    batteryConfigLoaded = true,
                    appSettings = AppSettings(
                        connectionSoundsEnabled = true,
                        boardWarningsEnabled = false,
                        vescFaultCollectionEnabled = false,
                        autoRecording = false,
                    ),
                ),
                onSuccess = {},
                onError = { _, _ -> },
            ),
        )
        controller.replaceAlertRulesForTesting(
            listOf(
                AlertRule(
                    boardId = boardId,
                    id = geigerRuleId,
                    controlId = "duty",
                    threshold = 75.0,
                    thresholdMax = 90.0,
                    enabled = true,
                    spec = "geiger:soft",
                    createdAt = 1L,
                ),
                AlertRule(
                    boardId = boardId,
                    id = singleRuleId,
                    controlId = "speed",
                    threshold = 30.0,
                    thresholdMax = null,
                    enabled = true,
                    spec = "alert:warning",
                    createdAt = 2L,
                ),
            ),
        )
        ready()
    }

    @After
    fun tearDown() {
        controller.onServiceDestroy()
        TelemetryRepository.resetForDatabaseSwap()
        AppDataRepository.resetForDatabaseSwap()
        ProfileStatsRepository.resetForDatabaseSwap()
        RideHistoryRepository.resetForDatabaseSwap()
        VescapeDatabase.closeAndReset()
    }

    @Test
    fun `fault frame stops ticking and sustained geiger and resumes on next in-range frame`() {
        sendTelemetry(dutyPercent = 80)
        assertTrue(feedback.activeGeiger.containsKey(geigerRuleId))
        assertTrue((feedback.activeGeiger[geigerRuleId] ?: 0.0) in 0.1..0.99)

        sendFault(code = 7)
        assertTrue(feedback.activeGeiger.isEmpty())

        sendTelemetry(dutyPercent = 80)
        assertTrue((feedback.activeGeiger[geigerRuleId] ?: 0.0) in 0.1..0.99)

        sendTelemetry(dutyPercent = 92)
        assertEquals(1.0, feedback.activeGeiger[geigerRuleId]!!, 0.0001)

        sendFault(code = 7)
        assertTrue(feedback.activeGeiger.isEmpty())

        sendTelemetry(dutyPercent = 92)
        assertEquals(1.0, feedback.activeGeiger[geigerRuleId]!!, 0.0001)
    }

    @Test
    fun `stale telemetry stops ticking and sustained geiger plays link lost cue and resumes after reconnect`() {
        sendTelemetry(dutyPercent = 80)
        assertTrue(feedback.activeGeiger.containsKey(geigerRuleId))
        feedback.linkCues.clear()

        scheduler.advance(4_000L)

        assertTrue(controller.boardStatus == BoardPhase.Reconnecting || controller.boardStatus == BoardPhase.Rescanning)
        assertTrue(feedback.activeGeiger.isEmpty())
        assertTrue(feedback.linkCues.contains(BoardLinkCue.OFF to true))

        completeReconnect()
        sendTelemetry(dutyPercent = 92)
        assertEquals(1.0, feedback.activeGeiger[geigerRuleId]!!, 0.0001)

        scheduler.advance(4_000L)
        assertTrue(feedback.activeGeiger.isEmpty())

        completeReconnect()
        sendTelemetry(dutyPercent = 92)
        assertEquals(1.0, feedback.activeGeiger[geigerRuleId]!!, 0.0001)
    }

    @Test
    fun `link loss stops ticking and sustained geiger preserves link lost cue and resumes`() {
        sendTelemetry(dutyPercent = 80)
        assertTrue(feedback.activeGeiger.containsKey(geigerRuleId))
        feedback.linkCues.clear()

        controller.transportListener.onTransportDisconnected(intentional = false, status = 8, message = "link lost")

        assertTrue(feedback.activeGeiger.isEmpty())
        assertTrue(feedback.linkCues.contains(BoardLinkCue.OFF to true))

        completeReconnect()
        sendTelemetry(dutyPercent = 92, speedKmh = 35.0)
        assertEquals(1.0, feedback.activeGeiger[geigerRuleId]!!, 0.0001)
        assertTrue(feedback.singles.contains("alert:warning"))

        controller.transportListener.onTransportDisconnected(intentional = false, status = 8, message = "link lost")
        assertTrue(feedback.activeGeiger.isEmpty())

        completeReconnect()
        sendTelemetry(dutyPercent = 92)
        assertEquals(1.0, feedback.activeGeiger[geigerRuleId]!!, 0.0001)
    }

    @Test
    fun `stopPolling stops geiger and ignores in-flight telemetry until polling resumes`() {
        sendTelemetry(dutyPercent = 80)
        assertTrue(feedback.activeGeiger.containsKey(geigerRuleId))

        controller.stopPollingForTesting()
        assertTrue(feedback.activeGeiger.isEmpty())

        sendTelemetry(dutyPercent = 92, speedKmh = 35.0)
        assertTrue(feedback.activeGeiger.isEmpty())
        assertTrue(feedback.singles.contains("alert:warning"))

        controller.startPollingForTesting()
        sendTelemetry(dutyPercent = 92)
        assertEquals(1.0, feedback.activeGeiger[geigerRuleId]!!, 0.0001)

        controller.stopPollingForTesting()
        assertTrue(feedback.activeGeiger.isEmpty())

        sendTelemetry(dutyPercent = 92)
        assertTrue(feedback.activeGeiger.isEmpty())

        controller.startPollingForTesting()
        sendTelemetry(dutyPercent = 80)
        assertTrue((feedback.activeGeiger[geigerRuleId] ?: 0.0) in 0.1..0.99)
    }

    @Test
    fun `alert coordinator stopAllGeiger only stops its own active rule ids`() {
        val sink = RecordingAlertFeedback()
        val coordinator = AlertCoordinator(feedback = { sink }, vibrateSingles = false)
        coordinator.replaceRules(
            listOf(
                AlertRule(
                    boardId = boardId,
                    id = geigerRuleId,
                    controlId = "duty",
                    threshold = 75.0,
                    thresholdMax = 90.0,
                    enabled = true,
                    spec = "geiger:soft",
                    createdAt = 1L,
                ),
            ),
        )

        sink.updateGeiger("preview", "geiger:mid", 0.6)
        coordinator.evaluateValues(mapOf("duty" to 85.0), null) { _, _ -> }
        assertEquals(setOf("preview", geigerRuleId), sink.activeGeiger.keys)

        coordinator.stopAllGeiger()

        assertEquals(setOf("preview"), sink.activeGeiger.keys)
    }

    private fun ready() {
        controller.transportListener.onTransportConnected()
        controller.transportListener.onTransportSubscribing()
        controller.transportListener.onTransportReady()
    }

    private fun completeReconnect() {
        val before = transport.connectCalls
        scheduler.advance(5_000L)
        assertTrue(transport.connectCalls > before)
        ready()
    }

    private fun sendTelemetry(dutyPercent: Int, speedKmh: Double = 0.0) {
        val payload = ByteArray(42)
        payload[0] = COMM_CUSTOM_APP_DATA.toByte()
        payload[1] = REFLOAT_MAGIC.toByte()
        payload[2] = REFLOAT_GET_ALLDATA.toByte()
        payload[3] = 2
        payload[10] = 2
        putInt16(payload, 23, 776)
        val rawSpeed = ((speedKmh / 3.6) * 10.0).toInt()
        putInt16(payload, 27, rawSpeed)
        payload[33] = (128 + dutyPercent).toByte()
        controller.transportListener.onTransportBytes(VescPacketCodec.encode(payload))
    }

    private fun sendFault(code: Int) {
        val payload = byteArrayOf(
            COMM_CUSTOM_APP_DATA.toByte(),
            REFLOAT_MAGIC.toByte(),
            REFLOAT_GET_ALLDATA.toByte(),
            69,
            code.toByte(),
        )
        controller.transportListener.onTransportBytes(VescPacketCodec.encode(payload))
    }

    private fun putInt16(buf: ByteArray, offset: Int, value: Int) {
        buf[offset] = ((value shr 8) and 0xff).toByte()
        buf[offset + 1] = (value and 0xff).toByte()
    }

    private class FakeTransport : SessionTransport {
        var connectCalls = 0
        override fun connect(deviceId: String) {
            connectCalls++
        }
        override fun disconnect(intentional: Boolean) = Unit
        override fun sendPayload(payload: ByteArray, tag: String?): Boolean = true
        override fun sendRemoteInput(payload: ByteArray, urgent: Boolean): Boolean = true
    }

    private class FakeReconnectPort : ReconnectBlePort {
        override fun hasScanner(): Boolean = true
        override fun startScan(
            targetId: String,
            onFound: (ReconnectScanMatch) -> Unit,
            onFailed: (errorCode: Int) -> Unit,
        ): Boolean {
            onFound(ReconnectScanMatch(address = targetId, rssi = -50))
            return true
        }

        override fun stopScan() = Unit
    }

    private class RecordingAlertFeedback : AlertFeedbackSink {
        override val presetVoiceEnabled: Boolean = true
        val activeGeiger = LinkedHashMap<String, Double>()
        val linkCues = mutableListOf<Pair<BoardLinkCue, Boolean>>()
        val singles = mutableListOf<String>()

        override fun prepare(Specs: List<String>, criticalTts: Boolean) = Unit
        override fun updateSessionSpeed(speedKmh: Double?) = Unit
        override fun updateGeiger(ruleId: String, spec: String, rangeDepth: Double, requestedAt: Long) {
            activeGeiger[ruleId] = rangeDepth
        }

        override fun stopGeiger(ruleId: String) {
            activeGeiger.remove(ruleId)
        }

        override fun speakVoice(
            announcement: VoiceAnnouncement,
            slot: String,
            requestedAt: Long,
            ignoreSpeedScale: Boolean,
            onDone: PlaybackDone,
        ) = Unit

        override fun speakAfterSeverity(
            severity: AlertSeverity,
            text: String,
            requestedAt: Long,
            ignoreSpeedScale: Boolean,
            onDone: PlaybackDone,
        ) = Unit

        override fun speakAdvisory(announcement: VoiceAnnouncement, onDone: PlaybackDone) = Unit
        override fun playSingle(spec: String, requestedAt: Long, onDone: PlaybackDone) {
            singles += spec
        }

        override fun vibrate(rangeDepth: Double?) = Unit
        override fun boardLinkCue(cue: BoardLinkCue, playCue: Boolean) {
            linkCues += cue to playCue
        }

        override fun playAppCue(cue: String, onDone: PlaybackDone) = Unit
        override fun wake() = Unit
        override fun goIdle() = Unit
        override fun setSoundSettings(settings: AppSettings) = Unit
        override fun preview(spec: String) = Unit
        override fun release() = Unit
    }
}
