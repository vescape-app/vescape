package expo.modules.vescapecore.integration

import android.content.Context
import android.os.Handler
import android.os.Looper
import app.vescape.core.connection.BoardConnectState
import app.vescape.core.connection.BoardLinkFlow
import app.vescape.core.config.BoardConfigRevisionSource
import app.vescape.core.power.BoardPowerOffOutcome
import expo.modules.vescapecore.connection.PendingLinkConnect
import expo.modules.vescapecore.connection.createBoardLinkFlow
import app.vescape.core.config.RefloatConfigEncoder
import app.vescape.core.config.RefloatFieldOverlay
import expo.modules.vescapecore.faults.VescFaultCoordinator
import expo.modules.vescapecore.faults.VescFaultOccurrence
import expo.modules.vescapecore.protocol.HubBoardLink
import expo.modules.vescapecore.protocol.writeTestResult
import expo.modules.vescapecore.service.BoardConnects
import expo.modules.vescapecore.service.BoardSessionHost
import expo.modules.vescapecore.telemetry.AppDataRepository
import expo.modules.vescapecore.telemetry.RideHistoryRepository
import expo.modules.vescapecore.telemetry.TelemetryRepository
import expo.modules.vescapecore.virtualboard.VirtualBoards
import app.vescape.core.warnings.BoardWarningKind
import expo.modules.vescapecore.warnings.BoardWarningRegistry
import app.vescape.core.warnings.CellSpreadDetector
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import org.json.JSONArray
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.model.MultipleFailureException
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.LooperMode
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.math.abs

// @parity /modules/vescape-core/ios/integration/CoreIntegrationTests.swift
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
@LooperMode(LooperMode.Mode.PAUSED)
class CoreIntegrationTest {
    private val client = OkHttpClient.Builder().callTimeout(30, TimeUnit.SECONDS).build()

    @Test
    fun testCoreAgainstVirtualHub() {
        val input = System.getenv("VESCAPE_CORE_INTEGRATION_CASES")
        assumeTrue("Run bun run test:core-integration to start the Virtual Hub", input != null)
        val cases = JSONArray(input).let { array ->
            (0 until array.length()).map { CoreIntegrationCase.parse(array.getJSONObject(it)) }
        }
        check(cases.isNotEmpty()) { "No boards configured" }
        val context = RuntimeEnvironment.getApplication()
        checkNotNull(VirtualBoards.setOverrideUrl(context, cases.first().hubUrl)) { "Invalid Virtual Hub URL" }
        val failures = mutableListOf<Throwable>()
        try {
            for (board in cases) {
                val hub = HubControl(board.hubUrl, client)
                for ((name, scenario) in scenarios) {
                    val startNs = System.nanoTime()
                    runCatching {
                        scenario(board, hub)
                        val path = checkNotNull(board.results[name]) { "No result path for $name" }
                        writeTestResult(path, (System.nanoTime() - startNs) / 1e9)
                    }.onFailure {
                        System.err.println("FAIL ${board.label} $name: ${it.message}")
                        it.printStackTrace(System.err)
                        runCatching { hub.command(board.boardId, "reset") }
                        failures += AssertionError("${board.label} $name: ${it.message}", it)
                    }
                }
            }
        } finally {
            client.dispatcher.executorService.shutdown()
            client.connectionPool.evictAll()
        }
        MultipleFailureException.assertEmpty(failures)
    }

    private val scenarios: List<Pair<String, (CoreIntegrationCase, HubControl) -> Unit>> = listOf(
        "discovery" to ::discovery,
        "link" to ::link,
        "lifecycle" to ::lifecycle,
        "telemetry" to ::telemetry,
        "config" to ::config,
        "recording" to ::recording,
        "alerts" to ::alerts,
        "move" to ::move,
        "power-off" to ::powerOff,
    )

    // @platform-diff Android scans the Virtual Hub directly; module-level scanning needs a live Expo module.
    private fun discovery(board: CoreIntegrationCase, hub: HubControl) = withSession { session ->
        val context = session.context
        var mark = session.events.mark
        val scan = checkNotNull(
            VirtualBoards.scan(
                context,
                Handler(Looper.getMainLooper()),
                onDevice = { session.events.record("onDevice", mapOf("id" to it.id)) },
                onDeviceLost = { session.events.record("onDeviceLost", mapOf("id" to it)) },
            ),
        ) { "Virtual Hub scanning is unavailable" }
        try {
            waitForDevice(session, "onDevice", board.boardId, mark)
            val candidate = CoreIntegration.probe(context, board.boardId, session.events)
            check(candidate.vescFirmwareVersion?.contains(board.vesc) == true) {
                "Board Probe read firmware ${candidate.vescFirmwareVersion}, expected ${board.vesc}"
            }
            check(candidate.refloatBaseVersion == board.refloatBase) {
                "Board Probe read Refloat ${candidate.refloatBaseVersion}, expected ${board.refloatBase}"
            }
            val appBoardId = CoreIntegration.registerBoard(context, board.label, board.boardId, candidate)
            session.connect(CoreIntegration.connectConfig(context, appBoardId))
            val repo = AppDataRepository.get(context)
            session.events.until("the paired board config to persist") {
                runBlocking {
                    repo.getBoardConfigValues(appBoardId, board.refloatBase) != null &&
                        repo.getLatestMotorConfigValues(appBoardId) != null
                }
            }
            session.disconnect()
            mark = session.events.mark
            hub.power(board.boardId, false)
            waitForDevice(session, "onDeviceLost", board.boardId, mark)
            mark = session.events.mark
            hub.power(board.boardId, true)
            waitForDevice(session, "onDevice", board.boardId, mark)
        } finally {
            scan.stop()
        }
    }

    private fun link(board: CoreIntegrationCase, hub: HubControl) = withSession { session ->
        val context = session.context
        val events = session.events
        val flow = createBoardLinkFlow(context, Handler(Looper.getMainLooper())) {
            events.record("onBoardProbeProgress", it)
        }
        val repo = AppDataRepository.get(context)
        runBlocking { repo.updateSetting("autoRecording", true) }
        try {
            val boardId = "core-it-${UUID.randomUUID()}"
            val start = events.mark
            var mark = start
            val probeId = linkProbe(flow, board, events)
            val linked = events.call<Map<String, Any?>>("the Board Link of ${board.boardId}") { done, fail ->
                flow.finalize(probeId, boardId, board.boardId, "direct", done, fail)
            }
            val steps = events.since(mark, "onBoardProbeProgress").mapNotNull { it["step"] as? String }
            check(steps.takeLast(3) == listOf("session", "config", "motor-config")) { "Board Link progress was $steps" }
            check(linked["refloatBaseVersion"] == board.refloatBase) { "Board Link returned $linked" }
            check((linked["vescFirmwareVersion"] as? String)?.contains(board.vesc) == true) { "Board Link returned $linked" }
            check(
                runBlocking {
                    repo.getBoardConfigValues(boardId, board.refloatBase) != null &&
                        repo.getLatestMotorConfigValues(boardId) != null
                },
            ) { "Board Link finished without persisted board and motor config" }
            check(session.phase == "idle") { "Board Link left the session ${session.phase}" }
            check(BoardConnects.get(context).state == BoardConnectState.Idle) { "Board Link did not leave linking" }
            check(PendingLinkConnect.consume(boardId)) { "Board Link armed no saved-link connect" }
            check(events.since(start, "recording").none { it["enabled"] == true }) { "Board Link session started recording" }
            TelemetryRepository.get(context).flushBlocking()
            runBlocking {
                repo.upsertBoard(
                    mapOf("id" to boardId, "name" to board.label, "createdAt" to System.currentTimeMillis(), "link" to linked),
                    mapOf("presets" to mapOf("speed" to "preset(safe)"), "rules" to emptyList<Any>()),
                )
            }
            check(runBlocking { repo.getBoards() }.any { it["id"] == boardId }) {
                "The Board saved after its Board Link is not listed"
            }

            mark = events.mark
            val cancelledProbeId = linkProbe(flow, board, events)
            var outcome: Result<Map<String, Any?>>? = null
            flow.finalize(
                cancelledProbeId,
                boardId,
                board.boardId,
                "direct",
                {
                    outcome = Result.success(it)
                    events.wake()
                },
                { code, message ->
                    outcome = Result.failure(CallFailure(code, message))
                    events.wake()
                },
            )
            events.until("the Board Link config step") {
                events.since(mark, "onBoardProbeProgress").any { it["step"] == "config" }
            }
            flow.cancel(cancelledProbeId, "core_integration")
            val cancelled = expectFailure("a cancelled Board Link") {
                events.until("the cancelled Board Link") { outcome?.getOrThrow() != null }
            }
            check(cancelled.code == "PROBE_CANCELLED") { "Cancelled Board Link failed with ${cancelled.code}" }
            check(session.phase == "idle") { "Cancelled Board Link left the session ${session.phase}" }
            check(!PendingLinkConnect.consume(boardId)) { "Cancelled Board Link armed a connect" }
            check(events.since(start, "recording").none { it["enabled"] == true }) { "Board Link session started recording" }
        } finally {
            BoardSessionHost.freshConfigPersisted = null
            BoardSessionHost.linkConfigUnavailable = null
            BoardSessionHost.linkSessionEnded = null
        }
    }

    private fun linkProbe(flow: BoardLinkFlow, board: CoreIntegrationCase, events: SessionEvents): String {
        val probeId = "core-it-probe-${UUID.randomUUID()}"
        val probed = events.call<Map<String, Any?>>("the Board Probe of ${board.boardId}") { done, fail ->
            flow.probe(probeId, board.boardId, done, fail)
        }
        val candidates = probed["candidates"] as? List<*> ?: emptyList<Any>()
        check(candidates.any { (it as? Map<*, *>)?.get("transport") == "direct" }) {
            "Board Probe found no direct link: $probed"
        }
        return probeId
    }

    private fun lifecycle(board: CoreIntegrationCase, hub: HubControl) = withSession { session ->
        val context = session.context
        val primary = CoreIntegration.pair(context, "${board.label} primary", board.boardId, session.events)
        val spare = CoreIntegration.pair(context, "${board.label} spare", board.spareBoardId, session.events)
        session.connect(CoreIntegration.connectConfig(context, primary))

        var mark = session.events.mark
        hub.command(board.boardId, "drop")
        session.reconnected(mark, "the dropped link reconnects")

        mark = session.events.mark
        hub.power(board.boardId, false)
        session.waitForPhase("the powered-off board to drop") { it != "connected" }
        hub.power(board.boardId, true)
        session.reconnected(mark, "power returns", 60_000)

        session.connect(CoreIntegration.connectConfig(context, spare))
        session.events.until("the previous board link to go idle") {
            hub.status(board.boardId).optString("link") == "idle"
        }

        HubBoardLink(client, hub.socketUrl(board.spareBoardId), deadlineNs(30_000)).use { takeover ->
            takeover.connect()
            session.waitForPhase("the taken-over session to end") { it == "error" }
            check(session.board["error"] != null) { "Takeover left no board error" }
            check(hub.status(board.spareBoardId).optString("link") == "linked") {
                "The session reclaimed the board after a takeover"
            }
        }

        val removable = hub.create(board.vesc, board.refloat, "Removable ${UUID.randomUUID()}")
        try {
            val appBoardId = CoreIntegration.pair(context, "${board.label} removable", removable, session.events)
            session.connect(CoreIntegration.connectConfig(context, appBoardId))
        } catch (error: Throwable) {
            runCatching { hub.remove(removable) }
            throw error
        }
        hub.remove(removable)
        session.waitForPhase("the removed board session to end") { it == "error" }
    }

    private fun telemetry(board: CoreIntegrationCase, hub: HubControl) = withSession { session ->
        val context = session.context
        val appBoardId = CoreIntegration.pair(context, board.label, board.boardId, session.events)
        session.connect(CoreIntegration.connectConfig(context, appBoardId))
        var mark = session.events.mark
        hub.command(board.boardId, "ride 20")
        val riding = session.liveTick(mark, "riding at 20 km/h") { value(it, "speed") > 15 }
        check(value(riding, "dutyCycle") > 0) { "No duty cycle while riding" }
        check(value(riding, "batteryVoltage") > 0) { "No battery voltage" }
        session.liveTick(mark, "the speed and duty peaks to track the ride") {
            value(it, "speedPeak") > 15 && value(it, "dutyPeak") > 0
        }
        session.liveTick(mark, "the trip distance to grow") { value(it, "odometer") > value(riding, "odometer") + 5 }

        mark = session.events.mark
        hub.command(board.boardId, "dismount")
        session.liveTick(mark, "the board to stop") { abs(value(it, "speed")) < 1 }
        mark = session.events.mark
        hub.command(board.boardId, "pitch 7.5")
        session.liveTick(mark, "the pinned pitch") { abs(value(it, "pitch") - 7.5) < 0.2 }
        hub.command(board.boardId, "pitch off")

        hub.command(board.boardId, "fault 2")
        session.events.until("an open fault") { activeFault(context, appBoardId)?.code == 2 }
        hub.command(board.boardId, "fault off")
        session.events.until("the fault to clear") {
            val faults = runBlocking { VescFaultCoordinator.get(context).allFaults() }
            faults.any { it.boardId == appBoardId && it.clearedAtMs != null } && activeFault(context, appBoardId) == null
        }
        check(session.phase == "connected") { "Session left connected state after a fault" }
    }

    private fun config(board: CoreIntegrationCase, hub: HubControl) = withSession { session ->
        val context = session.context
        val repo = AppDataRepository.get(context)
        val appBoardId = CoreIntegration.pair(context, board.label, board.boardId, session.events)
        val connectConfig = CoreIntegration.connectConfig(context, appBoardId)
        val firstConnectMark = session.events.mark
        session.connect(connectConfig)
        waitForInitialConfigRead(session, firstConnectMark)
        val kp0 = kp(refresh(session))
        apply(session, appBoardId, mapOf("kp" to kp0 + 0.5))
        val kp1 = kp(refresh(session))
        check(abs(kp1 - (kp0 + 0.5)) < 0.05) { "Read back kp $kp1, wrote ${kp0 + 0.5}" }
        val stored = runBlocking { repo.getBoardConfigValues(appBoardId, board.refloatBase) }
        check(stored?.let { abs(kp(it.values) - kp1) < 0.001 } == true) { "Stored kp disagrees with the board" }

        val mismatch = expectFailure("a write against a stale schema") {
            apply(session, appBoardId, mapOf("kp" to kp0), expectedSchemaHash = "stale")
        }
        check(mismatch.code == "CONFIG_SCHEMA_MISMATCH") { "Stale schema write failed with ${mismatch.code}" }
        hub.command(board.boardId, "write ack-not-applied")
        val unapplied = expectFailure("a write the board did not apply") {
            apply(session, appBoardId, mapOf("kp" to kp0 + 0.75))
        }
        check(unapplied.code == "CONFIG_VERIFY_FAILED") { "Unapplied write failed with ${unapplied.code}" }
        hub.command(board.boardId, "write ack")
        val kpAfterIgnoredWrite = kp(refresh(session))
        check(abs(kpAfterIgnoredWrite - kp1) < 0.001) { "Unapplied write changed kp to $kpAfterIgnoredWrite" }

        session.disconnect()
        val externalKp = kp0 + 1.0
        writeExternally(hub, board, externalKp)
        val mark = session.events.mark
        session.connect(connectConfig)
        waitForInitialConfigRead(session, mark)
        refresh(session)
        val notice = session.events.await("the config change notice") {
            session.events.since(mark, "onBoardConfigChangeNotice").mapNotNull { it["notice"] as? Map<*, *> }.lastOrNull()
        }
        val diff = (notice["diffs"] as? List<*>)?.filterIsInstance<Map<String, Any?>>()?.firstOrNull { it["fieldId"] == "kp" }
        check(diff?.let { abs(value(it, "newValue") - externalKp) < 0.05 && abs(value(it, "oldValue") - kp1) < 0.05 } == true) {
            "Config change notice has no kp diff to $externalKp: $notice"
        }
        check(runBlocking { repo.getBoardConfigChangeNotice(appBoardId) } != null) { "Config change notice was not stored" }

        val revisions = runBlocking { repo.getBoardConfigRevisions(appBoardId) }
        check(revisions.firstOrNull()?.get("source") == BoardConfigRevisionSource.EXTERNAL.wire) {
            "Newest revision is not the external change"
        }
        val appRevision = checkNotNull(revisions.firstOrNull { it["source"] == BoardConfigRevisionSource.APP.wire }) {
            "No app revision to revert to"
        }
        val plan = runBlocking {
            repo.planBoardConfigRevert(appBoardId, BoardSessionHost.currentBoardConfigValues(), appRevision["id"] as Long)
        }
        @Suppress("UNCHECKED_CAST")
        apply(
            session,
            appBoardId,
            plan["changes"] as Map<String, Any?>,
            BoardConfigRevisionSource.REVERT,
            plan["currentSchemaHash"] as String,
        )
        val kpReverted = kp(refresh(session))
        check(abs(kpReverted - kp1) < 0.001) { "Revert restored kp $kpReverted, expected $kp1" }
        check(runBlocking { repo.getBoardConfigRevisions(appBoardId) }.firstOrNull()?.get("source") == BoardConfigRevisionSource.REVERT.wire) {
            "Newest revision is not the revert"
        }
        runBlocking { repo.dismissBoardConfigChangeNotice(appBoardId) }
        check(runBlocking { repo.getBoardConfigChangeNotice(appBoardId) } == null) { "Dismissed notice is still stored" }
    }

    private fun recording(board: CoreIntegrationCase, hub: HubControl) = withSession { session ->
        val context = session.context
        runBlocking { AppDataRepository.get(context).updateSetting("autoRecording", true) }
        val appBoardId = CoreIntegration.pair(context, board.label, board.boardId, session.events)
        session.connect(CoreIntegration.connectConfig(context, appBoardId))
        check(session.recordingEnabled) { "Auto-recording did not start" }
        val mark = session.events.mark
        hub.command(board.boardId, "ride 20")
        val riding = session.liveTick(mark, "riding at 20 km/h") { value(it, "speed") > 15 }
        session.liveTick(mark, "a recorded stretch of riding") { value(it, "odometer") > value(riding, "odometer") + 15 }
        val stopMark = session.events.mark
        hub.command(board.boardId, "dismount")
        session.liveTick(stopMark, "the board to stop") { abs(value(it, "speed")) < 1 }
        session.disconnect()
        check(!session.recordingEnabled) { "Recording kept running after the session ended" }
        TelemetryRepository.get(context).flushBlocking()

        val page = runBlocking {
            RideHistoryRepository.get(context).getPage(mapOf("boardIds" to listOf(appBoardId), "limit" to 5))
        }
        val sessions = (page["sessions"] as? List<*>).orEmpty().filterIsInstance<Map<String, Any?>>()
        check(sessions.size == 1) { "Expected one recorded ride, found ${sessions.size}" }
        val ride = sessions[0]
        check(value(ride, "sampleCount") > 0) { "Recorded ride has no samples" }
        check(value(ride, "maxSpeedKmh") > 15) { "Recorded ride peaked at ${value(ride, "maxSpeedKmh")} km/h" }
        check(value(ride, "distanceM") > 0) { "Recorded ride has no distance" }
        val startAtMs = checkNotNull(CoreIntegration.number(ride, "startAtMs")) { "Recorded ride has no time span" }
        val endAtMs = checkNotNull(CoreIntegration.number(ride, "endAtMs")) { "Recorded ride has no time span" }
        val samples = runBlocking {
            TelemetryRepository.get(context).getSamples(
                mapOf("fromMs" to startAtMs.toLong(), "toMs" to endAtMs.toLong(), "boardId" to appBoardId),
            )
        }
        check(samples.isNotEmpty()) { "Recorded ride has no persisted telemetry" }
    }

    private fun alerts(board: CoreIntegrationCase, hub: HubControl) = withSession { session ->
        val context = session.context
        val probed = CoreIntegration.probe(context, board.boardId, session.events)
        check(probed.hasBms) { "Board Probe found no BMS" }
        val appBoardId = CoreIntegration.registerBoard(context, board.label, board.boardId, probed)
        val ruleId = "core-it-speed"
        runBlocking {
            AppDataRepository.get(context).upsertAlertRule(
                mapOf(
                    "boardId" to appBoardId,
                    "id" to ruleId,
                    "controlId" to "speed",
                    "threshold" to 15.0,
                    "enabled" to true,
                    "createdAt" to System.currentTimeMillis(),
                ),
            )
        }
        val connectConfig = CoreIntegration.connectConfig(context, appBoardId)
        val connectMark = session.events.mark
        session.connect(connectConfig)
        session.events.await("a BMS frame") { session.events.since(connectMark, "onBms").lastOrNull() }
        for (ride in listOf("first", "second")) {
            val rideMark = session.events.mark
            hub.command(board.boardId, "ride 20")
            session.liveTick(rideMark, "the $ride speed alert") { ruleId in firedAlerts(it) }
            val stopMark = session.events.mark
            hub.command(board.boardId, "stop")
            session.liveTick(stopMark, "the speed to recover") { abs(value(it, "speed")) < 1 }
        }

        val warnings = BoardWarningRegistry.get(context)
        val cellMark = session.events.mark
        hub.command(board.boardId, "cell 3 300mv")
        hub.command(board.boardId, "ride 10")
        session.events.await("a BMS frame with a weak cell") {
            session.events.since(cellMark, "onBms").lastOrNull {
                (cellSpread(it) ?: 0.0) > CellSpreadDetector.WARN_THRESHOLD_V
            }
        }
        session.events.until("a cell spread warning", 45_000) {
            runBlocking { warnings.warningsForBoard(appBoardId) }.any { it.kind == BoardWarningKind.CELL_SPREAD.wire }
        }
        hub.command(board.boardId, "cell off")
        hub.command(board.boardId, "dismount")
        session.disconnect()
        val mark = session.events.mark
        session.connect(connectConfig)
        session.events.await("a healthy BMS frame") {
            session.events.since(mark, "onBms").lastOrNull { bms ->
                cellSpread(bms)?.let { it < CellSpreadDetector.WARN_THRESHOLD_V } == true
            }
        }
        session.disconnect()
        session.events.until("the cell spread warning to clear") {
            runBlocking { warnings.warningsForBoard(appBoardId) }.none { it.kind == BoardWarningKind.CELL_SPREAD.wire }
        }
    }

    private fun move(board: CoreIntegrationCase, hub: HubControl) = withSession { session ->
        val context = session.context
        val appBoardId = CoreIntegration.pair(context, board.label, board.boardId, session.events)
        session.connect(CoreIntegration.connectConfig(context, appBoardId))
        val (moveCommand, otherCommand) =
            if (board.refloatBase.startsWith("1.2.")) "RC_MOVE" to "REMOTE" else "REMOTE" to "RC_MOVE"

        val moveSinceMs = System.currentTimeMillis()
        session.events.until("Board Move to be accepted on a trusted link") { BoardSessionHost.startBoardMove(40) }
        check(!BoardSessionHost.setRemoteTilt(200)) { "Remote Tilt took the slot from Board Move" }
        session.events.until("repeated $moveCommand packets") {
            hub.receivedCommands(board.boardId, moveSinceMs).count { it == moveCommand } >= 3
        }
        check(BoardSessionHost.stopBoardMove()) { "Board Move was not running" }
        session.events.until("the $moveCommand stop packet to arrive") {
            hub.receivedCommands(board.boardId, moveSinceMs).count { it == moveCommand } >= 4
        }
        check(otherCommand !in hub.receivedCommands(board.boardId, moveSinceMs)) {
            "Refloat ${board.refloatBase} received $otherCommand"
        }

        val tiltSinceMs = System.currentTimeMillis()
        check(BoardSessionHost.setRemoteTilt(200)) { "Remote Tilt was refused once Board Move stopped" }
        session.events.until("repeated Remote Tilt packets") {
            hub.receivedCommands(board.boardId, tiltSinceMs).count { it == "SET_CHUCK_DATA" } >= 3
        }
        check(BoardSessionHost.startBoardMove(-40)) { "Board Move did not take over from manual Remote Tilt" }
        check(BoardSessionHost.currentRemoteTiltState() == null) { "Remote Tilt kept streaming under Board Move" }
        check(BoardSessionHost.stopBoardMove()) { "Board Move was not running" }
        check(BoardSessionHost.setRemoteTilt(200)) { "Remote Tilt was refused after Board Move" }
        check(BoardSessionHost.stopRemoteTilt()) { "Remote Tilt was not running" }
        session.events.until("Remote Tilt to ease back to centre") { BoardSessionHost.currentRemoteTiltState() == null }
        check(session.phase == "connected") { "Session left connected state during Board Move" }
    }

    private fun powerOff(board: CoreIntegrationCase, hub: HubControl) = withSession { session ->
        val context = session.context
        val appBoardId = CoreIntegration.pair(context, board.label, board.boardId, session.events)
        val connectMark = session.events.mark
        session.connect(CoreIntegration.connectConfig(context, appBoardId))
        waitForInitialConfigRead(session, connectMark)

        try {
            val rideMark = session.events.mark
            hub.command(board.boardId, "ride 20")
            session.liveTick(rideMark, "riding at 20 km/h") { value(it, "speed") > 15 }

            val movingOutcome = requestPowerOff(session)
            check(movingOutcome == BoardPowerOffOutcome.NotIdle) {
                "Power off while riding returned $movingOutcome, expected NotIdle"
            }
            check(session.phase == "connected") { "Session left connected state after refused power off" }

            val stopMark = session.events.mark
            hub.command(board.boardId, "dismount")
            session.liveTick(stopMark, "the board to stop") { abs(value(it, "speed")) < 1 }

            val sinceMs = System.currentTimeMillis()
            val outcome = requestPowerOff(session)
            check(outcome == BoardPowerOffOutcome.PoweredOff) {
                "Power off while stationary returned $outcome, expected PoweredOff"
            }
            session.waitForPhase("the powered-off session to go idle") { it == "idle" }
            session.events.until("Virtual Board to power off after SHUTDOWN") {
                hub.status(board.boardId).optBoolean("powered", true) == false
            }
            check("SHUTDOWN" in hub.receivedCommands(board.boardId, sinceMs)) {
                "Virtual Board did not record SHUTDOWN command"
            }
        } finally {
            runCatching { hub.power(board.boardId, on = true) }
        }
    }

    private fun requestPowerOff(session: CoreSession): BoardPowerOffOutcome {
        var outcome: BoardPowerOffOutcome? = null
        BoardSessionHost.powerOffBoard { outcome = it }
        return session.events.await("power off outcome") { outcome }
    }

    private fun withSession(body: (CoreSession) -> Unit) {
        val session = CoreSession.start()
        try {
            body(session)
        } finally {
            session.stop()
        }
    }

    private fun waitForDevice(session: CoreSession, event: String, id: String, after: Int) {
        session.events.until("$event for $id") { session.events.since(after, event).any { it["id"] == id } }
    }

    private fun waitForInitialConfigRead(session: CoreSession, after: Int) {
        session.events.until("the initial board config read to finish") {
            val hasMotor = session.events.since(after, "onMotorConfigValues").any { it["values"] != null }
            val hasBoard = session.events.since(after, "onBoardConfigValues").any { event ->
                val values = event["values"] as? Map<*, *> ?: return@any false
                values["freshness"] == "fresh"
            }
            hasMotor && hasBoard
        }
    }

    private fun refresh(session: CoreSession): Map<*, *> {
        val map = session.events.call<Map<String, Any?>>("the board config read") { onSuccess, onError ->
            BoardSessionHost.refreshBoardConfigValues(onSuccess, onError)
        }
        return checkNotNull(map["values"] as? Map<*, *>) { "Board config read has no values" }
    }

    private fun apply(
        session: CoreSession,
        appBoardId: String,
        changes: Map<String, Any?>,
        source: BoardConfigRevisionSource = BoardConfigRevisionSource.APP,
        expectedSchemaHash: String? = null,
    ): Map<String, Any?> = session.events.call("the board config write") { onSuccess, onError ->
        BoardSessionHost.applyBoardConfigChangeset(appBoardId, changes, onSuccess, onError, source, expectedSchemaHash)
    }

    private fun expectFailure(label: String, body: () -> Unit): CallFailure {
        try {
            body()
        } catch (failure: CallFailure) {
            return failure
        }
        error("Expected $label to fail")
    }

    private fun writeExternally(hub: HubControl, board: CoreIntegrationCase, kp: Double) {
        val boardId = board.boardId
        HubBoardLink(client, hub.socketUrl(boardId), deadlineNs(30_000)).use { link ->
            link.connect()
            val schema = link.readSchema()
            val current = link.readConfig()
            link.writeRejectedConfig(current.config, current.packageSignature xor 1L, board.vesc)
            check(lastConfigWrite(hub, boardId) == "rejected") { "Board accepted a bad package signature" }
            val updated = RefloatConfigEncoder.encode(schema, current.config, mapOf("kp" to kp), RefloatFieldOverlay.empty)
            link.writeConfig(updated, current.packageSignature)
            check(lastConfigWrite(hub, boardId) == "accepted") { "Board rejected the external write" }
        }
    }

    private fun lastConfigWrite(hub: HubControl, boardId: String): String? =
        hub.status(boardId).getJSONObject("backend").optString("lastConfigWrite").takeIf { it.isNotEmpty() }

    private fun activeFault(context: Context, appBoardId: String): VescFaultOccurrence? =
        runBlocking { VescFaultCoordinator.get(context).allFaults() }
            .firstOrNull { it.boardId == appBoardId && it.clearedAtMs == null }

    private fun firedAlerts(tick: Map<String, Any?>): List<String> =
        (tick["firedAlerts"] as? List<*>).orEmpty().mapNotNull { (it as? Map<*, *>)?.get("ruleId") as? String }

    private fun cellSpread(bms: Map<String, Any?>): Double? {
        val cells = (bms["cellVoltages"] as? List<*>).orEmpty().mapNotNull { (it as? Number)?.toDouble() }
        if (cells.size < 2) return null
        return cells.max() - cells.min()
    }

    private fun kp(values: Map<*, *>): Double = checkNotNull((values["kp"] as? Number)?.toDouble()) { "Board config has no kp" }

    private fun value(body: Map<String, Any?>, key: String): Double = CoreIntegration.number(body, key) ?: Double.NEGATIVE_INFINITY

    private fun deadlineNs(timeoutMs: Long): Long = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs)
}
