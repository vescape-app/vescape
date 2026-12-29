import Foundation
import VescapeCore
import XCTest
@testable import VescapeNative

// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/integration/CoreIntegrationTest.kt
@MainActor
final class CoreIntegrationTests: XCTestCase {
  private typealias Scenario = (CoreIntegrationCase, HubControl) async throws -> Void

  func testCoreAgainstVirtualHub() async throws {
    let environment = ProcessInfo.processInfo.environment
    guard let input = environment["VESCAPE_CORE_INTEGRATION_CASES"] else {
      throw XCTSkip("Run bun run test:core-integration to start the Virtual Hub")
    }
    guard let home = environment["CFFIXED_USER_HOME"], !home.isEmpty else {
      throw TestFailure("Set CFFIXED_USER_HOME to a scratch directory so the suite never writes to the real home")
    }
    guard let database = VescapeDatabase.databaseURL else { throw TestFailure("No database path") }
    let scratchHome = URL(fileURLWithPath: home).resolvingSymlinksInPath().path + "/"
    let databasePath = database.resolvingSymlinksInPath().path
    try TestFailure.check(
      databasePath.hasPrefix(scratchHome),
      "The core database resolves to \(databasePath), outside CFFIXED_USER_HOME \(scratchHome)"
    )
    let cases = try JSONDecoder().decode([CoreIntegrationCase].self, from: Data(input.utf8))
    try TestFailure.check(!cases.isEmpty, "No boards configured")
    let suiteName = "vescape.core-integration.\(UUID().uuidString)"
    guard let defaults = UserDefaults(suiteName: suiteName) else { throw TestFailure("No defaults suite \(suiteName)") }
    let standardResumeStore = SessionResumeStore.shared
    VirtualHubStore.defaults = defaults
    SessionResumeStore.shared = SessionResumeStore(defaults: defaults)
    defer {
      VirtualHubStore.defaults = .standard
      SessionResumeStore.shared = standardResumeStore
      defaults.removePersistentDomain(forName: suiteName)
    }
    try TestFailure.check(
      VirtualBoards.setOverrideUrl(cases[0].hubUrl.absoluteString) != nil,
      "Rejected Virtual Hub URL \(cases[0].hubUrl)"
    )
    for board in cases {
      let hub = HubControl(hubUrl: board.hubUrl)
      for (name, scenario) in Self.scenarios {
        let start = ContinuousClock.now
        do {
          try await scenario(board, hub)
          let elapsed = start.duration(to: .now).components
          let seconds = Double(elapsed.seconds) + Double(elapsed.attoseconds) / 1e18
          guard let path = board.results[name] else { throw TestFailure("No result path for \(name)") }
          try writeTestResult(path, seconds: seconds)
        } catch {
          try? await hub.command(board.boardId, "reset")
          XCTFail("\(board.label) \(name): \(error.localizedDescription)")
        }
      }
    }
  }

  private static let scenarios: [(String, Scenario)] = [
    ("discovery", discovery),
    ("link", link),
    ("lifecycle", lifecycle),
    ("telemetry", telemetry),
    ("config", config),
    ("recording", recording),
    ("alerts", alerts),
    ("move", move),
    ("power-off", powerOff),
  ]

  private static func discovery(_ board: CoreIntegrationCase, _ hub: HubControl) async throws {
    let session = CoreSession()
    defer { session.stop() }
    var mark = session.events.mark
    session.controller.scan()
    try await waitForDevice(session, "onDevice", board.boardId, after: mark)
    let candidate = try await CoreIntegration.probe(board.boardId, events: session.events)
    try TestFailure.check(
      candidate.vescFirmwareVersion?.contains(board.vesc) == true,
      "Board Probe read firmware \(candidate.vescFirmwareVersion ?? "nil"), expected \(board.vesc)"
    )
    try TestFailure.check(
      candidate.refloatBaseVersion == board.refloatBase,
      "Board Probe read Refloat \(candidate.refloatBaseVersion ?? "nil"), expected \(board.refloatBase)"
    )
    let appBoardId = try CoreIntegration.registerBoard(name: board.label, bleId: board.boardId, probed: candidate)
    try await session.connect(try CoreIntegration.connectConfig(appBoardId: appBoardId))
    try await session.events.until("the paired board config to persist") {
      try BoardConfigStore.shared.load(boardId: appBoardId, refloatBaseVersion: board.refloatBase) != nil
        && MotorConfigStore.shared.loadLatest(boardId: appBoardId) != nil
    }
    try await session.disconnect()
    mark = session.events.mark
    try await hub.power(board.boardId, on: false)
    try await waitForDevice(session, "onDeviceLost", board.boardId, after: mark)
    mark = session.events.mark
    try await hub.power(board.boardId, on: true)
    try await waitForDevice(session, "onDevice", board.boardId, after: mark)
  }

  private static func link(_ board: CoreIntegrationCase, _ hub: HubControl) async throws {
    try AppDataRepository.shared.updateSetting("autoRecording", rawValue: true)
    let session = CoreSession()
    defer { session.stop() }
    let events = session.events
    let flow = createBoardLinkFlow(controller: session.controller, scheduler: MainQueueScheduler()) {
      events.record("onBoardProbeProgress", $0)
    }
    let boardId = "core-it-\(UUID().uuidString.lowercased())"
    let start = events.mark
    var mark = start
    let probeId = try await linkProbe(flow, board, events)
    let linked: [String: Any?] = try await events.call("the Board Link of \(board.boardId)") { done, fail in
      flow.finalize(
        probeId: probeId, boardId: boardId, bleId: board.boardId, rawTransport: "direct",
        onLinked: done, onError: fail
      )
    }
    let steps = events.since(mark, "onBoardProbeProgress").compactMap { ($0["step"] ?? nil) as? String }
    try TestFailure.check(
      Array(steps.suffix(3)) == ["session", "config", "motor-config"], "Board Link progress was \(steps)"
    )
    try TestFailure.check(
      (linked["refloatBaseVersion"] ?? nil) as? String == board.refloatBase, "Board Link returned \(linked)"
    )
    try TestFailure.check(
      ((linked["vescFirmwareVersion"] ?? nil) as? String)?.contains(board.vesc) == true, "Board Link returned \(linked)"
    )
    try TestFailure.check(
      try BoardConfigStore.shared.load(boardId: boardId, refloatBaseVersion: board.refloatBase) != nil
        && MotorConfigStore.shared.loadLatest(boardId: boardId) != nil,
      "Board Link finished without persisted board and motor config"
    )
    try TestFailure.check(session.phase == .idle, "Board Link left the session \(session.phase)")
    try TestFailure.check(session.controller.connects.state == .idle, "Board Link did not leave linking")
    try TestFailure.check(PendingLinkConnect.consume(boardId: boardId), "Board Link armed no saved-link connect")
    try TestFailure.check(
      !events.since(start, "recording").contains { ($0["enabled"] ?? nil) as? Bool == true },
      "Board Link session started recording"
    )
    TelemetryRepository.shared.flushBlocking()
    try AppDataRepository.shared.upsertBoard(
      ["id": boardId, "name": board.label, "createdAt": CoreIntegration.nowMs(), "link": linked] as [String: Any?],
      initialAlerts: ["presets": ["speed": "preset(safe)"], "rules": [] as [Any]]
    )
    try TestFailure.check(
      try AppDataRepository.shared.getBoards().contains { ($0["id"] ?? nil) as? String == boardId },
      "The Board saved after its Board Link is not listed"
    )

    mark = events.mark
    let cancelledProbeId = try await linkProbe(flow, board, events)
    var outcome: Result<[String: Any?], CallFailure>?
    flow.finalize(
      probeId: cancelledProbeId, boardId: boardId, bleId: board.boardId, rawTransport: "direct",
      onLinked: { outcome = .success($0); events.wake() },
      onError: { outcome = .failure(CallFailure(code: $0, message: $1)); events.wake() }
    )
    try await events.until("the Board Link config step") {
      events.since(mark, "onBoardProbeProgress").contains { ($0["step"] ?? nil) as? String == "config" }
    }
    flow.cancel(probeId: cancelledProbeId, reason: "core_integration")
    let cancelled = try await expectFailure("a cancelled Board Link") {
      try await events.await("the cancelled Board Link") { try outcome?.get() }
    }
    try TestFailure.check(cancelled.code == "PROBE_CANCELLED", "Cancelled Board Link failed with \(cancelled.code)")
    try TestFailure.check(session.phase == .idle, "Cancelled Board Link left the session \(session.phase)")
    try TestFailure.check(!PendingLinkConnect.consume(boardId: boardId), "Cancelled Board Link armed a connect")
    try TestFailure.check(
      !events.since(start, "recording").contains { ($0["enabled"] ?? nil) as? Bool == true },
      "Board Link session started recording"
    )
  }

  private static func linkProbe(_ flow: BoardLinkFlow, _ board: CoreIntegrationCase, _ events: SessionEvents) async throws -> String {
    let probeId = "core-it-probe-\(UUID().uuidString.lowercased())"
    let probed: [String: Any?] = try await events.call("the Board Probe of \(board.boardId)") { done, fail in
      flow.probe(probeId: probeId, bleId: board.boardId, onResult: done, onError: fail)
    }
    let candidates = (probed["candidates"] ?? nil) as? [[String: Any?]] ?? []
    try TestFailure.check(
      candidates.contains { ($0["transport"] ?? nil) as? String == "direct" }, "Board Probe found no direct link: \(probed)"
    )
    return probeId
  }

  private static func lifecycle(_ board: CoreIntegrationCase, _ hub: HubControl) async throws {
    let session = CoreSession()
    defer { session.stop() }
    let primary = try await CoreIntegration.pair(name: "\(board.label) primary", bleId: board.boardId, events: session.events)
    let spare = try await CoreIntegration.pair(name: "\(board.label) spare", bleId: board.spareBoardId, events: session.events)
    try await session.connect(try CoreIntegration.connectConfig(appBoardId: primary))

    var mark = session.events.mark
    try await hub.command(board.boardId, "drop")
    try await session.reconnected(after: mark, "the dropped link reconnects")

    mark = session.events.mark
    try await hub.power(board.boardId, on: false)
    try await session.waitForPhase("the powered-off board to drop") { $0 != .connected }
    try await hub.power(board.boardId, on: true)
    try await session.reconnected(after: mark, "power returns", within: .seconds(60))

    try await session.connect(try CoreIntegration.connectConfig(appBoardId: spare))
    try await session.events.until("the previous board link to go idle") {
      try await hub.status(board.boardId)["link"] as? String == "idle"
    }

    let takeover = HubBoardLink(socketUrl: try hub.socketUrl(board.spareBoardId))
    defer { takeover.close() }
    try await takeover.connect()
    try await session.waitForPhase("the taken-over session to end") { $0 == .error }
    try TestFailure.check(session.controller.boardError != nil, "Takeover left no board error")
    try TestFailure.check(
      try await hub.status(board.spareBoardId)["link"] as? String == "linked",
      "The session reclaimed the board after a takeover"
    )
    takeover.close()

    let removable = try await hub.create(vesc: board.vesc, refloat: board.refloat, name: "Removable \(UUID().uuidString)")
    do {
      let appBoardId = try await CoreIntegration.pair(
        name: "\(board.label) removable", bleId: removable, events: session.events
      )
      try await session.connect(try CoreIntegration.connectConfig(appBoardId: appBoardId))
    } catch {
      try? await hub.remove(removable)
      throw error
    }
    try await hub.remove(removable)
    try await session.waitForPhase("the removed board session to end") { $0 == .error }
  }

  private static func telemetry(_ board: CoreIntegrationCase, _ hub: HubControl) async throws {
    let session = CoreSession()
    defer { session.stop() }
    let appBoardId = try await CoreIntegration.pair(name: board.label, bleId: board.boardId, events: session.events)
    try await session.connect(try CoreIntegration.connectConfig(appBoardId: appBoardId))
    var mark = session.events.mark
    try await hub.command(board.boardId, "ride 20")
    let riding = try await session.liveTick(after: mark, "riding at 20 km/h") { value($0, "speed") > 15 }
    try TestFailure.check(value(riding, "dutyCycle") > 0, "No duty cycle while riding")
    try TestFailure.check(value(riding, "batteryVoltage") > 0, "No battery voltage")
    _ = try await session.liveTick(after: mark, "the speed and duty peaks to track the ride") {
      value($0, "speedPeak") > 15 && value($0, "dutyPeak") > 0
    }
    _ = try await session.liveTick(after: mark, "the trip distance to grow") {
      value($0, "odometer") > value(riding, "odometer") + 5
    }

    mark = session.events.mark
    try await hub.command(board.boardId, "dismount")
    _ = try await session.liveTick(after: mark, "the board to stop") { abs(value($0, "speed")) < 1 }
    mark = session.events.mark
    try await hub.command(board.boardId, "pitch 7.5")
    _ = try await session.liveTick(after: mark, "the pinned pitch") { abs(value($0, "pitch") - 7.5) < 0.2 }
    try await hub.command(board.boardId, "pitch off")

    try await hub.command(board.boardId, "fault 2")
    try await session.events.until("an open fault") { try activeFault(appBoardId)?.code == 2 }
    try await hub.command(board.boardId, "fault off")
    try await session.events.until("the fault to clear") {
      try VescFaultCoordinator.shared.allFaults().contains { $0.boardId == appBoardId && $0.clearedAtMs != nil }
        && activeFault(appBoardId) == nil
    }
    try TestFailure.check(session.phase == .connected, "Session left connected state after a fault")
  }

  private static func config(_ board: CoreIntegrationCase, _ hub: HubControl) async throws {
    let session = CoreSession()
    defer { session.stop() }
    let appBoardId = try await CoreIntegration.pair(name: board.label, bleId: board.boardId, events: session.events)
    let connectConfig = try CoreIntegration.connectConfig(appBoardId: appBoardId)
    let firstConnectMark = session.events.mark
    try await session.connect(connectConfig)
    try await waitForInitialConfigRead(session, after: firstConnectMark)
    let kp0 = try kp(try await refresh(session))
    _ = try await apply(session, appBoardId, ["kp": kp0 + 0.5])
    let kp1 = try kp(try await refresh(session))
    try TestFailure.check(abs(kp1 - (kp0 + 0.5)) < 0.05, "Read back kp \(kp1), wrote \(kp0 + 0.5)")
    let stored = try BoardConfigStore.shared.load(boardId: appBoardId, refloatBaseVersion: board.refloatBase)
    try TestFailure.check(
      stored.flatMap { try? kp($0.values) }.map { abs($0 - kp1) < 0.001 } == true,
      "Stored kp disagrees with the board"
    )

    let mismatch = try await expectFailure("a write against a stale schema") {
      try await apply(session, appBoardId, ["kp": kp0], expectedSchemaHash: "stale")
    }
    try TestFailure.check(mismatch.code == "CONFIG_SCHEMA_MISMATCH", "Stale schema write failed with \(mismatch.code)")
    try await hub.command(board.boardId, "write ack-not-applied")
    let unapplied = try await expectFailure("a write the board did not apply") {
      try await apply(session, appBoardId, ["kp": kp0 + 0.75])
    }
    try TestFailure.check(unapplied.code == "CONFIG_VERIFY_FAILED", "Unapplied write failed with \(unapplied.code)")
    try await hub.command(board.boardId, "write ack")
    let kpAfterIgnoredWrite = try kp(try await refresh(session))
    try TestFailure.check(abs(kpAfterIgnoredWrite - kp1) < 0.001, "Unapplied write changed kp to \(kpAfterIgnoredWrite)")

    try await session.disconnect()
    let externalKp = kp0 + 1.0
    try await writeExternally(hub, board, kp: externalKp)
    let mark = session.events.mark
    try await session.connect(connectConfig)
    try await waitForInitialConfigRead(session, after: mark)
    _ = try await refresh(session)
    let notice = try await session.events.await("the config change notice") {
      session.events.since(mark, "onBoardConfigChangeNotice").compactMap { ($0["notice"] ?? nil) as? [String: Any?] }.last
    }
    let diff = (notice["diffs"] as? [[String: Any?]])?.first { $0["fieldId"] as? String == "kp" }
    try TestFailure.check(
      diff.map { abs(value($0, "newValue") - externalKp) < 0.05 && abs(value($0, "oldValue") - kp1) < 0.05 } == true,
      "Config change notice has no kp diff to \(externalKp): \(notice)"
    )
    try TestFailure.check(try BoardConfigStore.shared.loadNotice(boardId: appBoardId) != nil, "Config change notice was not stored")

    let revisions = try BoardConfigStore.shared.loadRevisions(boardId: appBoardId)
    try TestFailure.check(revisions.first?.source == .external, "Newest revision is not the external change")
    guard let appRevision = revisions.first(where: { $0.source == .app }) else {
      throw TestFailure("No app revision to revert to")
    }
    let plan = try BoardConfigStore.shared.planRevert(
      boardId: appBoardId,
      current: session.controller.currentBoardConfigValues(),
      revisionId: appRevision.id
    )
    _ = try await apply(session, appBoardId, plan.changes, source: .revert, expectedSchemaHash: plan.currentSchemaHash)
    let kpReverted = try kp(try await refresh(session))
    try TestFailure.check(abs(kpReverted - kp1) < 0.001, "Revert restored kp \(kpReverted), expected \(kp1)")
    try TestFailure.check(
      try BoardConfigStore.shared.loadRevisions(boardId: appBoardId).first?.source == .revert,
      "Newest revision is not the revert"
    )
    try BoardConfigStore.shared.dismissNotice(boardId: appBoardId)
    try TestFailure.check(try BoardConfigStore.shared.loadNotice(boardId: appBoardId) == nil, "Dismissed notice is still stored")
  }

  private static func recording(_ board: CoreIntegrationCase, _ hub: HubControl) async throws {
    try AppDataRepository.shared.updateSetting("autoRecording", rawValue: true)
    let session = CoreSession()
    defer { session.stop() }
    let appBoardId = try await CoreIntegration.pair(name: board.label, bleId: board.boardId, events: session.events)
    try await session.connect(try CoreIntegration.connectConfig(appBoardId: appBoardId))
    try TestFailure.check(session.controller.telemetryRecordingEnabled(), "Auto-recording did not start")
    let mark = session.events.mark
    try await hub.command(board.boardId, "ride 20")
    let riding = try await session.liveTick(after: mark, "riding at 20 km/h") { value($0, "speed") > 15 }
    _ = try await session.liveTick(after: mark, "a recorded stretch of riding") {
      value($0, "odometer") > value(riding, "odometer") + 15
    }
    let stopMark = session.events.mark
    try await hub.command(board.boardId, "dismount")
    _ = try await session.liveTick(after: stopMark, "the board to stop") { abs(value($0, "speed")) < 1 }
    try await session.disconnect()
    try TestFailure.check(!session.controller.telemetryRecordingEnabled(), "Recording kept running after the session ended")
    TelemetryRepository.shared.flushBlocking()

    let page = try RideHistoryRepository.shared.getPage(["boardIds": [appBoardId], "limit": 5])
    let sessions = page["sessions"] as? [[String: Any?]] ?? []
    try TestFailure.check(sessions.count == 1, "Expected one recorded ride, found \(sessions.count)")
    let ride = sessions[0]
    try TestFailure.check(value(ride, "sampleCount") > 0, "Recorded ride has no samples")
    try TestFailure.check(value(ride, "maxSpeedKmh") > 15, "Recorded ride peaked at \(value(ride, "maxSpeedKmh")) km/h")
    try TestFailure.check(value(ride, "distanceM") > 0, "Recorded ride has no distance")
    guard let startAtMs = CoreIntegration.number(ride, "startAtMs"), let endAtMs = CoreIntegration.number(ride, "endAtMs") else {
      throw TestFailure("Recorded ride has no time span")
    }
    let samples = try TelemetryRepository.shared.getSamples([
      "fromMs": Int64(startAtMs),
      "toMs": Int64(endAtMs),
      "boardId": appBoardId,
    ])
    try TestFailure.check(!samples.isEmpty, "Recorded ride has no persisted telemetry")
  }

  private static func alerts(_ board: CoreIntegrationCase, _ hub: HubControl) async throws {
    let session = CoreSession()
    defer { session.stop() }
    let probed = try await CoreIntegration.probe(board.boardId, events: session.events)
    try TestFailure.check(probed.hasBms, "Board Probe found no BMS")
    let appBoardId = try CoreIntegration.registerBoard(name: board.label, bleId: board.boardId, probed: probed)
    let ruleId = "core-it-speed"
    try AppDataRepository.shared.upsertAlertRule([
      "boardId": appBoardId, "id": ruleId, "controlId": "speed", "threshold": 15.0, "enabled": true,
      "createdAt": CoreIntegration.nowMs(),
    ])
    let connectConfig = try CoreIntegration.connectConfig(appBoardId: appBoardId)
    let connectMark = session.events.mark
    try await session.connect(connectConfig)
    _ = try await session.events.await("a BMS frame") { session.events.since(connectMark, "onBms").last }
    for ride in ["first", "second"] {
      let rideMark = session.events.mark
      try await hub.command(board.boardId, "ride 20")
      _ = try await session.liveTick(after: rideMark, "the \(ride) speed alert") { firedAlerts($0).contains(ruleId) }
      let stopMark = session.events.mark
      try await hub.command(board.boardId, "stop")
      _ = try await session.liveTick(after: stopMark, "the speed to recover") { abs(value($0, "speed")) < 1 }
    }

    let cellMark = session.events.mark
    try await hub.command(board.boardId, "cell 3 300mv")
    try await hub.command(board.boardId, "ride 10")
    _ = try await session.events.await("a BMS frame with a weak cell") {
      session.events.since(cellMark, "onBms").last { (cellSpread($0) ?? 0) > CellSpreadDetector.warnThresholdV }
    }
    try await session.events.until("a cell spread warning", within: .seconds(45)) {
      try BoardWarningRegistry.shared.warningsForBoard(appBoardId).contains { $0.kind == BoardWarningKind.cellSpread.rawValue }
    }
    try await hub.command(board.boardId, "cell off")
    try await hub.command(board.boardId, "dismount")
    try await session.disconnect()
    let mark = session.events.mark
    try await session.connect(connectConfig)
    _ = try await session.events.await("a healthy BMS frame") {
      session.events.since(mark, "onBms").last { cellSpread($0).map { $0 < CellSpreadDetector.warnThresholdV } == true }
    }
    try await session.disconnect()
    try await session.events.until("the cell spread warning to clear") {
      try !BoardWarningRegistry.shared.warningsForBoard(appBoardId).contains { $0.kind == BoardWarningKind.cellSpread.rawValue }
    }
  }

  private static func move(_ board: CoreIntegrationCase, _ hub: HubControl) async throws {
    let session = CoreSession()
    defer { session.stop() }
    let controller = session.controller
    let appBoardId = try await CoreIntegration.pair(name: board.label, bleId: board.boardId, events: session.events)
    try await session.connect(try CoreIntegration.connectConfig(appBoardId: appBoardId))
    let (moveCommand, otherCommand) = board.refloatBase.hasPrefix("1.2.") ? ("RC_MOVE", "REMOTE") : ("REMOTE", "RC_MOVE")
    func received(since sinceMs: Int64) async throws -> [String] {
      try await hub.receivedCommands(board.boardId, sinceMs: sinceMs)
    }

    let moveSinceMs = nowMs()
    try await session.events.until("Board Move to be accepted on a trusted link") { controller.startBoardMove(input: 40) }
    try TestFailure.check(!controller.setRemoteTilt(value: 200), "Remote Tilt took the slot from Board Move")
    try await session.events.until("repeated \(moveCommand) packets") {
      try await received(since: moveSinceMs).filter { $0 == moveCommand }.count >= 3
    }
    try TestFailure.check(controller.stopBoardMove(), "Board Move was not running")
    try await session.events.until("the \(moveCommand) stop packet to arrive") {
      try await received(since: moveSinceMs).filter { $0 == moveCommand }.count >= 4
    }
    let moveTraffic = try await received(since: moveSinceMs)
    try TestFailure.check(!moveTraffic.contains(otherCommand), "Refloat \(board.refloatBase) received \(otherCommand)")

    let tiltSinceMs = nowMs()
    try TestFailure.check(controller.setRemoteTilt(value: 200), "Remote Tilt was refused once Board Move stopped")
    try await session.events.until("repeated Remote Tilt packets") {
      try await received(since: tiltSinceMs).filter { $0 == "SET_CHUCK_DATA" }.count >= 3
    }
    try TestFailure.check(controller.startBoardMove(input: -40), "Board Move did not take over from manual Remote Tilt")
    try TestFailure.check(controller.remoteTiltState() == nil, "Remote Tilt kept streaming under Board Move")
    try TestFailure.check(controller.stopBoardMove(), "Board Move was not running")
    try TestFailure.check(controller.setRemoteTilt(value: 200), "Remote Tilt was refused after Board Move")
    try TestFailure.check(controller.stopRemoteTilt(), "Remote Tilt was not running")
    try await session.events.until("Remote Tilt to ease back to centre") { controller.remoteTiltState() == nil }
    try TestFailure.check(session.phase == .connected, "Session left connected state during Board Move")
  }

  private static func powerOff(_ board: CoreIntegrationCase, _ hub: HubControl) async throws {
    let session = CoreSession()
    defer { session.stop() }
    let controller = session.controller
    let appBoardId = try await CoreIntegration.pair(name: board.label, bleId: board.boardId, events: session.events)
    let connectMark = session.events.mark
    try await session.connect(try CoreIntegration.connectConfig(appBoardId: appBoardId))
    try await waitForInitialConfigRead(session, after: connectMark)

    do {
      let rideMark = session.events.mark
      try await hub.command(board.boardId, "ride 20")
      _ = try await session.liveTick(after: rideMark, "riding at 20 km/h") { value($0, "speed") > 15 }

      let movingOutcome = await requestPowerOff(controller)
      try TestFailure.check(
        movingOutcome == .notIdle,
        "Power off while riding returned \(movingOutcome.rawValue), expected not-idle"
      )
      try TestFailure.check(session.phase == .connected, "Session left connected state after refused power off")

      let stopMark = session.events.mark
      try await hub.command(board.boardId, "dismount")
      _ = try await session.liveTick(after: stopMark, "the board to stop") { abs(value($0, "speed")) < 1 }

      let sinceMs = nowMs()
      let outcome = await requestPowerOff(controller)
      try TestFailure.check(
        outcome == .poweredOff,
        "Power off while stationary returned \(outcome.rawValue), expected powered-off"
      )
      try await session.waitForPhase("the powered-off session to go idle") { $0 == .idle }
      try await session.events.until("Virtual Board to power off after SHUTDOWN") {
        try await hub.status(board.boardId)["powered"] as? Bool == false
      }
      let commands = try await hub.receivedCommands(board.boardId, sinceMs: sinceMs)
      try TestFailure.check(commands.contains("SHUTDOWN"), "Virtual Board did not record SHUTDOWN command")
      try? await hub.power(board.boardId, on: true)
    } catch {
      try? await hub.power(board.boardId, on: true)
      throw error
    }
  }

  private static func requestPowerOff(_ controller: BoardSessionController) async -> BoardPowerOffOutcome {
    await withCheckedContinuation { continuation in
      controller.powerOffBoard { outcome in
        continuation.resume(returning: outcome)
      }
    }
  }

  private static func nowMs() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }

  private static func waitForDevice(_ session: CoreSession, _ event: String, _ id: String, after mark: Int) async throws {
    try await session.events.until("\(event) for \(id)") {
      session.events.since(mark, event).contains { ($0["id"] ?? nil) as? String == id }
    }
  }

  private static func waitForInitialConfigRead(_ session: CoreSession, after mark: Int) async throws {
    try await session.events.until("the initial board config read to finish") {
      let hasMotor = session.events.since(mark, "onMotorConfigValues").contains { ($0["values"] ?? nil) != nil }
      let hasBoard = session.events.since(mark, "onBoardConfigValues").contains {
        guard let values = ($0["values"] ?? nil) as? [String: Any?] else { return false }
        return (values["freshness"] as? String) == "fresh"
      }
      return hasMotor && hasBoard
    }
  }

  private static func refresh(_ session: CoreSession) async throws -> [String: Any] {
    let map = try await session.events.call("the board config read") {
      session.controller.refreshBoardConfigValues(onSuccess: $0, onError: $1)
    }
    guard let values = (map["values"] ?? nil) as? [String: Any] else { throw TestFailure("Board config read has no values") }
    return values
  }

  @discardableResult
  private static func apply(
    _ session: CoreSession,
    _ appBoardId: String,
    _ changes: [String: Any],
    source: BoardConfigRevisionSource = .app,
    expectedSchemaHash: String? = nil
  ) async throws -> [String: Any?] {
    try await session.events.call("the board config write") {
      session.controller.applyBoardConfigChangeset(
        boardId: appBoardId,
        changes: changes,
        source: source,
        expectedSchemaHash: expectedSchemaHash,
        onSuccess: $0,
        onError: $1
      )
    }
  }

  private static func expectFailure(_ label: String, _ body: () async throws -> [String: Any?]) async throws -> CallFailure {
    do {
      _ = try await body()
    } catch let failure as CallFailure {
      return failure
    }
    throw TestFailure("Expected \(label) to fail")
  }

  private static func writeExternally(_ hub: HubControl, _ board: CoreIntegrationCase, kp: Double) async throws {
    let boardId = board.boardId
    let link = HubBoardLink(socketUrl: try hub.socketUrl(boardId))
    defer { link.close() }
    try await link.connect()
    let schema = try await link.readSchema()
    let current = try await link.readConfig()
    try await link.writeRejectedConfig(current.config, signature: current.packageSignature ^ 1, firmware: board.vesc)
    try TestFailure.check(try await lastConfigWrite(hub, boardId) == "rejected", "Board accepted a bad package signature")
    let updated = try RefloatConfigEncoder.encode(schema: schema, rawConfig: current.config, fields: ["kp": kp], overlay: .empty)
    try await link.writeConfig(updated, signature: current.packageSignature)
    try TestFailure.check(try await lastConfigWrite(hub, boardId) == "accepted", "Board rejected the external write")
  }

  private static func lastConfigWrite(_ hub: HubControl, _ boardId: String) async throws -> String? {
    (try await hub.status(boardId)["backend"] as? [String: Any])?["lastConfigWrite"] as? String
  }

  private static func activeFault(_ appBoardId: String) throws -> VescFaultOccurrence? {
    try VescFaultCoordinator.shared.allFaults().first { $0.boardId == appBoardId && $0.clearedAtMs == nil }
  }

  private static func firedAlerts(_ tick: [String: Any?]) -> [String] {
    ((tick["firedAlerts"] ?? nil) as? [[String: Any?]] ?? []).compactMap { ($0["ruleId"] ?? nil) as? String }
  }

  private static func cellSpread(_ bms: [String: Any?]) -> Double? {
    let cells = ((bms["cellVoltages"] ?? nil) as? [Any] ?? []).compactMap { ($0 as? NSNumber)?.doubleValue }
    guard cells.count >= 2, let low = cells.min(), let high = cells.max() else { return nil }
    return high - low
  }

  private static func kp(_ values: [String: Any]) throws -> Double {
    guard let kp = (values["kp"] as? NSNumber)?.doubleValue else { throw TestFailure("Board config has no kp") }
    return kp
  }

  private static func value(_ body: [String: Any?], _ key: String) -> Double {
    CoreIntegration.number(body, key) ?? -.infinity
  }
}
