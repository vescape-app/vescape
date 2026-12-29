package expo.modules.vescapecore.service

import android.Manifest
import android.app.Activity
import android.app.Application
import android.content.Intent
import android.os.Looper
import app.vescape.core.connection.BoardConnectOrigin
import app.vescape.core.connection.BoardConnectState
import app.vescape.core.connection.SWITCH_CHOICE_MS
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.runtime.LinkIdentity
import expo.modules.vescapecore.connection.FakeRadio
import expo.modules.vescapecore.integration.SessionEvents
import expo.modules.vescapecore.telemetry.AppDataRepository
import java.time.Duration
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

private const val A = "AA:AA:AA:AA:AA:AA"
private const val B = "BB:BB:BB:BB:BB:BB"
private const val D = "DD:DD:DD:DD:DD:DD"

/** @parity /modules/vescape-core/ios/connection/BoardConnectsTests.swift */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class BoardConnectsTest {
    private val connects = BoardConnects.get(RuntimeEnvironment.getApplication())
    private val events = SessionEvents()
    private val outcomes = mutableListOf<String>()
    private lateinit var service: CoreForegroundService
    private lateinit var radio: FakeRadio

    @Before
    fun setUp() {
        shadowOf(connects.context as Application).grantPermissions(Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN)
        ManualDisconnectAutoStartGate.clear(connects.context)
        CompanionRestartGate.clear(connects.context)
        radio = FakeRadio(connects.context)
        radio.setLocationGranted(false)
        service = attachedService()
    }

    @After
    fun tearDown() {
        BoardSessionHost.liveStateChanged = null
        BoardSessionHost.setAppVisible(connects.context, false)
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

        connects.disallow(BoardConnectOrigin.AutoStart)

        assertEquals(listOf("rejected CONNECT_NOT_ALLOWED"), outcomes)
        assertTrue(shadowOf(service).isStoppedBySelf)
    }

    @Test
    fun `a start while the service stops waits for the next service`() {
        service.onStartCommand(Intent(ACTION_START_SESSION), 0, 1)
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
        openApp()
        connects.autoStart("bb:bb:bb:bb:bb:bb")
        events.until("Auto start to select its Board") {
            runBlocking { repo.getTypedSettings().selectedBoardId } == "B"
        }

        assertEquals("B", connectedBoardId())
    }

    @Test
    fun `Auto start replaces the session launch began for an absent Board`() {
        val repo = repoWithAutomaticStarts()
        radio.setLocationOn(false)
        openApp()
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
    fun `a Board out of range leaves the app idle until it advertises`() {
        repoWithAutomaticStarts()
        waitForBoard("A")

        assertEquals("idle", board()["phase"])
        assertNull(connectedBoardId())
        assertNull(shadowOf(connects.context as Application).nextStartedService)
        assertFalse(connects.connectPending)

        radio.advertise("BB:BB:BB:BB:BB:BB")
        assertTrue(connects.state is BoardConnectState.Waiting)
        radio.advertise("AA:AA:AA:AA:AA:AA")
        events.until("A to begin") { connectedBoardId() == "A" }
        assertEquals(0, radio.scans)
    }

    @Test
    fun `one appearance starts one session when Auto start fires too`() {
        repoWithAutomaticStarts()
        waitForBoard("A")
        val callbacks = radio.callbacks

        radio.advertise("AA:AA:AA:AA:AA:AA", callbacks)
        connects.autoStart("AA:AA:AA:AA:AA:AA")
        radio.advertise("AA:AA:AA:AA:AA:AA", callbacks)
        events.until("a session to begin") { connectedBoardId() == "A" }
        val session = connects.state

        radio.advertise("AA:AA:AA:AA:AA:AA", callbacks)
        connects.autoStart("AA:AA:AA:AA:AA:AA")
        settle()
        assertEquals(session, connects.state)
    }

    @Test
    fun `hiding the app stops the scan and opening it waits again`() {
        repoWithAutomaticStarts()
        waitForBoard("A")
        val stale = radio.callbacks

        BoardSessionHost.setAppVisible(connects.context, false)
        assertEquals(0, radio.scans)
        radio.advertise("AA:AA:AA:AA:AA:AA", stale)
        settle()
        assertEquals(BoardConnectState.Idle, connects.state)

        restartService()
        waitForBoard("A")
        radio.advertise("AA:AA:AA:AA:AA:AA")
        events.until("A to begin") { connectedBoardId() == "A" }
    }

    @Test
    fun `a process without UI neither scans nor connects`() {
        repoWithAutomaticStarts()
        connects.launch()
        settle()

        assertEquals(BoardConnectState.Idle, connects.state)
        assertEquals(0, radio.scans)
    }

    @Test
    fun `a rider stop while waiting holds until a Board is selected`() {
        repoWithAutomaticStarts()
        waitForBoard("A")

        connects.stop(byRider = true)
        BoardSessionHost.setAppVisible(connects.context, false)
        openApp()
        settle()
        assertEquals(BoardConnectState.Idle, connects.state)

        connects.boardSelected("A")
        events.until("waiting to start again") { connects.state is BoardConnectState.Waiting }
    }

    @Test
    fun `a nearby selected Board is in reach but not connected with auto-connect off or after a manual stop`() {
        val repo = repoWithAutomaticStarts()
        runBlocking {
            repo.updateSetting("companionPresenceEnabled", false)
            repo.updateSetting("autoConnect", false)
        }
        openApp()
        events.until("the linked Boards to be watched") { radio.scans == 1 }
        assertEquals(emptyList<String>(), inReach())

        radio.advertise(A)
        settle()
        assertEquals(BoardConnectState.Idle, connects.state)
        assertEquals(listOf("A"), inReach())

        runBlocking { repo.updateSetting("autoConnect", true) }
        connects.launch()
        events.until("waiting to start") { connects.state is BoardConnectState.Waiting }
        connects.stop(byRider = true)
        radio.advertise(A)
        settle()
        assertEquals(BoardConnectState.Idle, connects.state)
        assertEquals(listOf("A"), inReach())
        assertNull(connectedBoardId())
    }

    @Test
    fun `another Board in reach is offered while auto-connect keeps waiting on the same scan`() {
        repoWithAutomaticStarts()
        waitForBoard("A")
        val scan = radio.callbacks
        events.until("B to be watched") {
            radio.advertise(B)
            inReach() == listOf("B")
        }
        idleFor(SWITCH_CHOICE_MS)
        assertEquals("B", reach()["switchBoardId"])
        assertEquals("A", (connects.state as BoardConnectState.Waiting).boardId)

        connects.boardSelected("A")
        connects.stop(byRider = true)
        settle()
        assertEquals(scan, radio.callbacks)
        assertEquals("B", reach()["switchBoardId"])

        connect("B")
        assertEquals(0, radio.scans)
        assertEquals(emptyList<String>(), inReach())
        assertNull(reach()["switchBoardId"])
    }

    @Test
    fun `reach publishes once per change and ends when the app hides or Bluetooth goes off`() {
        repoWithAutomaticStarts()
        waitForBoard("A")
        var published = 0
        BoardSessionHost.liveStateChanged = { published += 1 }
        events.until("B to be watched") {
            radio.advertise(B)
            inReach() == listOf("B")
        }
        repeat(20) { radio.advertise(B, rssi = -40 - it) }
        assertEquals(1, published)

        radio.setBluetoothOn(false)
        assertEquals(emptyList<String>(), inReach())
        assertEquals(2, published)
        radio.setBluetoothOn(true)
        events.until("the scan to resume") { radio.scans == 1 }
        radio.advertise(B)
        assertEquals(listOf("B"), inReach())

        BoardSessionHost.setAppVisible(connects.context, false)
        assertEquals(emptyList<String>(), inReach())
        assertEquals(0, radio.scans)
    }

    @Test
    fun `a deleted Board leaves reach`() {
        val repo = repoWithAutomaticStarts()
        runBlocking { repo.upsertBoard(savedBoard("D", D), null) }
        waitForBoard("A")
        events.until("D to be watched") {
            radio.advertise(D)
            inReach() == listOf("D")
        }
        runBlocking { repo.deleteBoard("D") }
        connects.boardChanged("D", null)
        events.until("D to leave reach") { inReach().isEmpty() }
    }

    @Test
    fun `a scan that cannot see results does not connect a waiting Virtual Board`() {
        val repo = repoWithAutomaticStarts()
        runBlocking {
            repo.upsertBoard(savedBoard("V", "vb:v"), null)
            repo.setSelectedBoardId("V")
        }
        radio.setLocationGranted(false)
        openApp()
        events.until("V to be waited for") { connects.state is BoardConnectState.Waiting }
        settle()
        idleFor(1_000)
        assertEquals("V", (connects.state as BoardConnectState.Waiting).boardId)
    }

    @Test
    fun `a scan that failed before auto-connect was on still ends in a direct connect`() {
        val repo = repoWithAutomaticStarts()
        runBlocking {
            repo.updateSetting("companionPresenceEnabled", false)
            repo.updateSetting("autoConnect", false)
        }
        openApp()
        failScans()
        assertEquals(BoardConnectState.Idle, connects.state)

        runBlocking { repo.updateSetting("autoConnect", true) }
        connects.launch()
        events.until("waiting to start") { connects.state is BoardConnectState.Waiting }
        failScans()
        events.until("A to begin") { connectedBoardId() == "A" }
    }

    @Test
    fun `Board setup pauses waiting until it closes, also after its Board Probe`() {
        repoWithAutomaticStarts()
        waitForBoard("A")

        connects.boardSetupChanged(open = true)
        connects.linkingChanged(true)
        connects.stop(byRider = false)
        connects.linkingChanged(false)
        connects.appResumed()
        settle()
        assertEquals(BoardConnectState.Idle, connects.state)
        assertEquals(0, radio.scans)

        connects.boardSetupChanged(open = false)
        events.until("waiting to start again") { radio.scans == 1 }
    }

    @Test
    fun `a relinked Board is watched at its new address`() {
        val repo = repoWithAutomaticStarts()
        waitForBoard("A")
        val stale = radio.callbacks
        val waiting = connects.state

        connects.boardChanged("A", "AA:AA:AA:AA:AA:AA")
        assertEquals(waiting, connects.state)

        runBlocking { repo.upsertBoard(savedBoard("A", "CC:CC:CC:CC:CC:CC"), null) }
        connects.boardChanged("A", "CC:CC:CC:CC:CC:CC")
        radio.advertise("AA:AA:AA:AA:AA:AA", stale)
        events.until("the new link to be waited for") { connects.state is BoardConnectState.Waiting }
        radio.advertise("AA:AA:AA:AA:AA:AA")
        assertTrue(connects.state is BoardConnectState.Waiting)
        radio.advertise("CC:CC:CC:CC:CC:CC")
        events.until("A to begin") { connectedBoardId() == "A" }
    }

    @Test
    fun `turning Location off while waiting connects directly`() {
        repoWithAutomaticStarts()
        waitForBoard("A")

        radio.setLocationOn(false)
        events.until("A to begin") { connectedBoardId() == "A" }
    }

    @Test
    fun `a denied Location permission connects directly`() {
        repoWithAutomaticStarts()
        radio.setLocationGranted(false)
        openApp()
        events.until("A to begin") { connectedBoardId() == "A" }
    }

    @Test
    fun `Bluetooth turned on after launch still ends in a connect`() {
        repoWithAutomaticStarts()
        radio.setBluetoothOn(false)
        openApp()
        events.until("waiting to start") { connects.state is BoardConnectState.Waiting }
        settle()
        assertEquals(0, radio.scans)

        radio.setBluetoothOn(true)
        events.until("the scan to start") { radio.scans == 1 }
        radio.setBluetoothOn(false)
        assertEquals(0, radio.scans)
        radio.setBluetoothOn(true)
        events.until("the scan to resume") { radio.scans == 1 }
        radio.advertise("AA:AA:AA:AA:AA:AA")
        events.until("A to begin") { connectedBoardId() == "A" }
    }

    @Test
    fun `an activity recreated for a new configuration keeps the app visible`() {
        val app = connects.context
        val visibility = AppVisibility(app)
        val recreated = object : Activity() {
            override fun isChangingConfigurations() = true
        }
        val activity = Activity()

        visibility.onActivityStarted(recreated)
        visibility.onActivityStopped(recreated)
        assertTrue(BoardSessionHost.appVisible)
        visibility.onActivityStarted(activity)
        visibility.onActivityStopped(activity)
        assertFalse(BoardSessionHost.appVisible)
    }

    @Test
    fun `a reopen before the old activity stops ends the restart window`() {
        val app = connects.context
        val visibility = AppVisibility(app)
        val exiting = Activity()
        visibility.onActivityStarted(exiting)
        CompanionRestartGate.suppressFor(app, 10)

        visibility.onActivityStarted(Activity())
        visibility.onActivityStopped(exiting)

        assertTrue(BoardSessionHost.appVisible)
        assertFalse(CompanionRestartGate.isSuppressed(app))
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
        radio.setLocationGranted(true)
    }

    private fun failScans() = repeat(3) {
        events.until("a scan to fail") {
            idleFor(1_000)
            radio.scans == 1
        }
        radio.failScan()
    }

    @Test
    fun `ending a session without GPS drops foreground and stops the idle service`() {
        connect("A")
        assertTrue(service.controller.isForeground)

        connects.stop(byRider = true)
        settle()

        assertFalse(service.controller.isForeground)
        assertTrue(shadowOf(service).isStoppedBySelf)
    }

    private fun idleFor(ms: Long) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms))

    private fun reach(): Map<*, *> = BoardSessionHost.currentLiveState(connects.context)["reach"] as Map<*, *>

    private fun inReach(): List<*> = reach()["boardIds"] as List<*>

    private fun openApp() = BoardSessionHost.setAppVisible(connects.context, true)

    private fun waitForBoard(boardId: String) {
        openApp()
        events.until("$boardId to be watched") { radio.scans == 1 }
        assertEquals(boardId, (connects.state as BoardConnectState.Waiting).boardId)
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
