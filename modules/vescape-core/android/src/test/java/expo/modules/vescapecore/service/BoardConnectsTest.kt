package expo.modules.vescapecore.service

import android.Manifest
import android.app.Application
import android.content.Intent
import android.os.Looper
import app.vescape.core.connection.BoardConnectOrigin
import app.vescape.core.connection.BoardConnectState
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.runtime.LinkIdentity
import expo.modules.vescapecore.integration.SessionEvents
import expo.modules.vescapecore.telemetry.AppDataRepository
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** @parity /modules/vescape-core/ios/connection/BoardConnectsTests.swift */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class BoardConnectsTest {
    private val connects = BoardConnects.get(RuntimeEnvironment.getApplication())
    private val events = SessionEvents()
    private val outcomes = mutableListOf<String>()
    private lateinit var service: CoreForegroundService

    @Before
    fun setUp() {
        shadowOf(connects.context as Application).grantPermissions(Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN)
        ManualDisconnectAutoStartGate.clear(connects.context)
        CompanionRestartGate.clear(connects.context)
        service = attachedService()
    }

    @After
    fun tearDown() {
        connects.linkingChanged(false)
        connects.stop(byRider = false)
        BoardSessionHost.detach(service)
    }

    @Test
    fun `a rider stop while the Board loads starts no session and stores the disconnect`() {
        val config = CompletableDeferred<SessionConfig>()
        rider("A") { config.await() }
        assertTrue(connects.connectPending)

        connects.stop(byRider = true)
        config.complete(config("A"))
        settle()

        assertEquals(listOf("rejected ERROR"), outcomes)
        assertNull(connectedBoardId())
        assertTrue(ManualDisconnectAutoStartGate.isSuppressed(connects.context, "A"))
    }

    @Test
    fun `an app stop while the Board loads starts no session and stores nothing`() {
        val config = CompletableDeferred<SessionConfig>()
        rider("A") { config.await() }

        connects.stop(byRider = false)
        config.complete(config("A"))
        settle()

        assertEquals(listOf("rejected ERROR"), outcomes)
        assertNull(connectedBoardId())
        assertFalse(ManualDisconnectAutoStartGate.isSuppressed(connects.context, "A"))
    }

    @Test
    fun `a Board Probe while the Board loads starts no session`() {
        val config = CompletableDeferred<SessionConfig>()
        rider("A") { config.await() }

        connects.linkingChanged(true)
        config.complete(config("A"))
        settle()

        assertEquals(BoardConnectState.Linking, connects.state)
        assertNull(connectedBoardId())
        rider("A") { config("A") }
        assertEquals(listOf("rejected ERROR", "rejected PROBE_ACTIVE"), outcomes)
    }

    @Test
    fun `a failed replacement keeps the running session`() {
        connect("A")

        rider("B") { throw IllegalArgumentException("Board has no Board Link: B") }
        events.until("the replacement to fail") { outcomes.size == 2 }

        assertEquals(listOf("begun", "rejected NO_LINK"), outcomes)
        assertEquals("A", connectedBoardId())
        assertEquals("A", (connects.state as BoardConnectState.Session).boardId)
    }

    @Test
    fun `a start that cannot connect shows its error and leaves the next connect free`() {
        rider("A") { config("A").copy(transport = null) }
        events.until("the start to fail") { "failed NEEDS_LINK" in outcomes }

        assertEquals(BoardConnectState.Idle, connects.state)
        assertEquals("error", board()["phase"])
        assertTrue((board()["error"] as String).startsWith("Board Link has no detected transport"))
        connect("A")
    }

    @Test
    fun `the service stays through a load and stops once it is refused`() {
        val config = CompletableDeferred<SessionConfig>()
        connects.start(
            BoardStartRequest(
                BoardConnectOrigin.AutoStart,
                load = { config.await() },
                onRejected = { code, _ -> outcomes += "rejected $code" },
            ),
        )
        service.onStartCommand(Intent(ACTION_COMPANION_DEVICE_APPEARED), 0, 1)
        service.controller.stopGpsMonitoring()
        assertFalse(shadowOf(service).isStoppedBySelf)
        assertFalse(shadowOf(service).isForegroundStopped)

        connects.settingTurnedOff(BoardConnectOrigin.AutoStart)

        assertEquals(listOf("rejected CONNECT_NOT_ALLOWED"), outcomes)
        assertTrue(shadowOf(service).isStoppedBySelf)
    }

    @Test
    fun `a start while the service stops waits for the next service`() {
        connects.stop(byRider = false)
        assertTrue(service.controller.isStopping)

        rider("A") { config("A") }
        events.until("the session to wait for a service") { connects.state is BoardConnectState.Session }
        assertEquals(emptyList<String>(), outcomes)
        restartService()
        service.onStartCommand(Intent(ACTION_START_SESSION), 0, 1)

        assertEquals(listOf("begun"), outcomes)
        assertEquals("A", connectedBoardId())
    }

    @Test
    fun `Auto start connects its own Board and selects it only then`() {
        val repo = repoWithAutomaticStarts()
        ManualDisconnectAutoStartGate.suppress(connects.context, "B")
        connects.autoStart("bb:bb:bb:bb:bb:bb")
        events.until("Auto start to be refused") { connects.state == BoardConnectState.Idle }
        assertEquals("A", runBlocking { repo.getTypedSettings().selectedBoardId })

        ManualDisconnectAutoStartGate.clear(connects.context)
        restartService()
        connects.launch()
        connects.autoStart("bb:bb:bb:bb:bb:bb")
        events.until("Auto start to select its Board") {
            runBlocking { repo.getTypedSettings().selectedBoardId } == "B"
        }

        assertEquals("B", connectedBoardId())
    }

    @Test
    fun `Auto start replaces the session launch began for an absent Board`() {
        val repo = repoWithAutomaticStarts()
        connects.launch()
        events.until("launch to begin its session") { connectedBoardId() == "A" }

        connects.autoStart("AA:AA:AA:AA:AA:AA")
        events.until("Auto start for the same Board to be refused") { connects.state is BoardConnectState.Session }
        assertEquals(BoardConnectOrigin.Launch, (connects.state as BoardConnectState.Session).origin)

        connects.autoStart("BB:BB:BB:BB:BB:BB")
        events.until("Auto start to select its Board") {
            runBlocking { repo.getTypedSettings().selectedBoardId } == "B"
        }

        assertEquals("B", connectedBoardId())
    }

    @Test
    fun `a notification connect refused during a Board Probe leaves no foreground service`() {
        connects.linkingChanged(true)

        service.onStartCommand(Intent(ACTION_CONNECT_FROM_NOTIFICATION), 0, 1)

        assertEquals(BoardConnectState.Linking, connects.state)
        assertTrue(shadowOf(service).isForegroundStopped)
        assertTrue(shadowOf(service).isStoppedBySelf)
    }

    private fun repoWithAutomaticStarts() = AppDataRepository.get(connects.context).also { repo ->
        runBlocking {
            repo.upsertBoard(savedBoard("A", "AA:AA:AA:AA:AA:AA"), null)
            repo.upsertBoard(savedBoard("B", "BB:BB:BB:BB:BB:BB"), null)
            repo.setSelectedBoardId("A")
            repo.updateSetting("companionPresenceEnabled", true)
            repo.updateSetting("autoConnect", true)
        }
    }

    private fun restartService() {
        BoardSessionHost.detach(service)
        service = attachedService()
    }

    private fun rider(boardId: String, load: suspend () -> SessionConfig) = connects.start(
        BoardStartRequest(
            BoardConnectOrigin.Rider,
            boardId,
            load = { load() },
            onBegun = { outcomes += "begun" },
            onRejected = { code, _ -> outcomes += "rejected $code" },
            onError = { code, _ -> outcomes += "failed $code" },
        ),
    )

    private fun connect(boardId: String) {
        rider(boardId) { config(boardId) }
        events.until("$boardId to begin") { connectedBoardId() == boardId }
    }

    private fun settle() {
        Thread.sleep(50)
        shadowOf(Looper.getMainLooper()).idle()
    }

    private fun board(): Map<*, *> = service.controller.liveStateMapWithoutStorage()["board"] as Map<*, *>

    private fun connectedBoardId(): Any? = board()["connectedBoardId"]

    private fun config(boardId: String) = SessionConfig(
        appBoardId = boardId,
        deviceId = "AA:BB:CC:DD:EE:FF",
        deviceName = boardId,
        transport = BoardTransport.Direct,
        pollIntervalMs = 200L,
        recordingEnabled = false,
        batteryConfigLoaded = true,
    )

    private fun savedBoard(id: String, bleId: String) = mapOf(
        "id" to id,
        "name" to id,
        "createdAt" to 1L,
        "link" to mapOf(
            "bleId" to bleId,
            "transport" to BoardTransport.toBridge(BoardTransport.Direct),
            "linkVersion" to LinkIdentity.CURRENT_LINK_VERSION,
            "hasBms" to false,
        ),
    )
}
