import Foundation
import GRDB
import VescapeCore

private let t0: Int64 = 6_000_000
private let now: Int64 = 600_000_000
private let board = "board-a"

private func migrated() throws -> DatabaseQueue {
  let queue = try DatabaseQueue()
  try VescapeDatabase.migrator.migrate(queue)
  try queue.write { try $0.execute(sql: "INSERT INTO boards (id, name, created_at) VALUES (?, 'Board', 1)", arguments: [board]) }
  return queue
}

private func fault(_ id: String, _ lastObservedAtMs: Int64, _ clearedAtMs: Int64? = nil, owner: String = board) -> VescFaultOccurrence {
  VescFaultOccurrence(
    id: id, boardId: owner, code: 9, occurredAtMs: t0, lastObservedAtMs: lastObservedAtMs, clearedAtMs: clearedAtMs, dismissed: false)
}

private func capture(_ id: String, _ times: Int64...) -> StandaloneFaultCapture {
  StandaloneFaultCapture(
    capture: VescFaultCapture(occurrenceId: id, boardId: board, startedAtMs: t0 - 5_000, openedAtMs: t0, sampleCount: times.count),
    samples: times.map {
      VescFaultCaptureSample(
        capturedAtMs: $0, speed: 12.5, dutyCycle: nil, erpm: nil, batteryVoltage: nil, batteryCurrent: nil, motorCurrent: nil,
        tempMosfet: nil, tempMotor: nil, pitch: nil, roll: nil, balancePitch: nil, adc1: nil, adc2: nil, state: nil)
    })
}

private func warning(
  _ first: Int64, _ last: Int64, _ payload: String? = nil, kind: String = "cell-spread", severity: BoardWarningSeverity = .warn
) -> StandaloneBoardWarning {
  StandaloneBoardWarning(
    kind: kind, severity: severity, firstDetectedAtMs: first, lastDetectedAtMs: last, payloadJson: payload ?? "{\"last\":\(last)}")
}

private func battery(_ percent: Double, _ voltage: Double?, _ at: Int64) -> StandaloneLastBattery {
  StandaloneLastBattery(percent: percent, voltage: voltage, at: at)
}

extension DatabaseQueue {
  fileprivate func ingest(
    _ faults: [VescFaultOccurrence] = [], captures: [StandaloneFaultCapture] = [], warnings: [StandaloneBoardWarning] = [],
    battery: StandaloneLastBattery? = nil, odometer: StandaloneLastOdometer? = nil, telemetry: [ExternalChunk] = [], owner: String = board,
    liveFaultId: (String) -> String? = { _ in nil }, isRecording: Bool = false
  ) throws -> ExternalChunkIngestResult {
    try ingestExternalChunks(
      writer: { self }, epoch: try externalIngestEpoch(self),
      batch: ExternalChunkBatch(
        batchId: UUID().uuidString, telemetry: telemetry,
        boardState: ExternalBoardState(
          boardId: owner, faults: faults, captures: captures, warnings: warnings, lastBattery: battery, lastOdometer: odometer)),
      nowMs: now, liveFaultId: liveFaultId, isRecording: { isRecording })
  }

  fileprivate func long(_ sql: String) throws -> Int64? { try read { try Int64.fetchOne($0, sql: sql) } }

  fileprivate func fault(_ id: String) throws -> VescFaultOccurrence? { try VescFaultStore(dbWriter: self).getAll().first { $0.id == id } }

  fileprivate func setting(_ key: String, owner: String = board) throws -> (value: [String: Any], updatedAt: Int64)? {
    guard let row = try read({ try Row.fetchOne($0, sql: "SELECT * FROM board_settings WHERE board_id = ? AND key = ?", arguments: [owner, key]) }),
      let value = try JSONSerialization.jsonObject(with: Data((row["value_json"] as String).utf8)) as? [String: Any]
    else { return nil }
    return (value, row["updated_at"])
  }
}

/// @parity /modules/vescape-core/persistence-jvm/src/test/kotlin/expo/modules/vescapecore/telemetry/ExternalBoardStateIngestHostTest.kt
func runExternalBoardStateContract() throws {
  let changed = ExternalChunkIngestResult.committed(changed: true)
  let unchanged = ExternalChunkIngestResult.committed(changed: false)

  do {
    let queue = try migrated()
    let faults = [fault("f", t0 + 100, t0 + 200)]
    let captures = [capture("f", t0 - 100, t0 - 50, t0 - 50), capture("f", t0 - 100)]
    try require(try queue.ingest(faults, captures: captures) == changed, "a fault-only batch is a change")
    let seq = try queue.long("SELECT sync_seq FROM vesc_fault_occurrences") ?? 0
    try require(seq > 0, "the fault is pending upload")
    try require(try queue.ingest(faults, captures: captures) == unchanged, "a repeated fault changes nothing")
    let store = VescFaultCaptureStore(dbWriter: queue)
    try require(try store.getSamples("f").map(\.capturedAtMs) == [t0 - 100, t0 - 50], "capture samples are stored once")
    try require(try store.getCapture("f")?.sampleCount == 2, "the sample count matches the rows")
    try require(try queue.fault("f") == faults[0], "the fault keeps its watch times")
    try require(try queue.long("SELECT sync_seq FROM vesc_fault_occurrences") == seq, "a repeated fault is not uploaded again")
  }

  do {
    let queue = try migrated()
    let store = VescFaultStore(dbWriter: queue)
    try store.upsert(fault("f", t0 + 500, t0 + 600))
    try store.setDismissed("f", true)
    try require(try queue.ingest([fault("f", t0 + 100)]) == unchanged, "an older open fault does not reopen it")
    try require(try queue.ingest([fault("f", t0 + 100, t0 + 700)]) == unchanged, "a later clearance is ignored")
    try require(try queue.ingest([fault("f", t0 + 550, t0 + 580)]) == changed, "a newer observation and earlier clearance merge")
    let stored = try queue.fault("f")
    try require(stored?.lastObservedAtMs == t0 + 550 && stored?.clearedAtMs == t0 + 580 && stored?.dismissed == true, "monotonic lifecycle")
    try store.upsert(fault("f", t0 + 560))
    try require(try queue.fault("f")?.clearedAtMs == t0 + 580, "a stale live observation cannot reopen it either")
  }

  do {
    let queue = try migrated()
    try VescFaultStore(dbWriter: queue).upsert(fault("other", t0 + 100, owner: "board-b"))
    let early = try chunk(board, [watchSample(t0 + 50), watchSample(t0 + 100)])
    try require(try queue.ingest([fault("f", t0 + 100)], telemetry: [early]) == changed, "the fault is stored")
    try require(try queue.fault("f")?.clearedAtMs == nil, "a sample up to the last observation does not close it")
    _ = try queue.ingest(telemetry: [try chunk(board, [watchSample(t0 + 5_000), watchSample(t0 + 9_000)])])
    let closed = try queue.fault("f")
    try require(closed?.clearedAtMs == t0 + 5_000 && closed?.lastObservedAtMs == t0 + 100, "the first later sample closes it")
    try require(try queue.ingest([fault("late", t0 + 6_000)]) == changed, "a fault can arrive after its telemetry")
    try require(try queue.fault("late")?.clearedAtMs == t0 + 9_000, "stored samples close a late fault")
    try require(try queue.fault("other")?.clearedAtMs == nil, "another Board's fault stays open")
  }

  do {
    let queue = try migrated()
    let store = BoardWarningStore(dbWriter: queue)
    func only() throws -> BoardWarning {
      let warnings = try store.getForBoard(board)
      try require(warnings.count == 1, "one finding is stored")
      return warnings[0]
    }
    try require(
      try queue.ingest(warnings: [warning(200, 300), warning(1, 900, kind: "battery-config-mismatch")]) == changed, "a finding is a change")
    try require(try queue.ingest(warnings: [warning(100, 250, severity: .critical)]) == changed, "an older finding moves the start")
    var stored = try only()
    try require(stored.firstDetectedAtMs == 100 && stored.lastDetectedAtMs == 300, "earliest first, latest last")
    try require(stored.severity == "warn" && stored.payloadJson == "{\"last\":300}", "the newer payload stays")
    try require(try queue.ingest(warnings: [warning(150, 300, "{\"other\":1}")]) == unchanged, "a covered finding changes nothing")
    try require(try queue.ingest(warnings: [warning(350, 400, severity: .critical)]) == changed, "a newer finding merges")
    stored = try only()
    try require(stored.firstDetectedAtMs == 100 && stored.lastDetectedAtMs == 400, "the start is kept")
    try require(stored.severity == "critical" && stored.payloadJson == "{\"last\":400}", "the newer payload wins")
    try require(try queue.ingest() == unchanged, "a batch without findings clears nothing")
    try require(try queue.long("SELECT COUNT(*) FROM sync_actions") == 0, "ingest never records a delete")
    _ = try only()
  }

  do {
    let queue = try migrated()
    let store = BoardWarningStore(dbWriter: queue)
    let deletes: [(Int64) throws -> Void] = [
      { try store.delete(board, "cell-spread", clearedAtMs: $0) },
      { try store.deleteForBoard(board, clearedAtMs: $0) },
    ]
    var at: Int64 = 1_000
    for delete in deletes {
      try require(try queue.ingest(warnings: [warning(at - 10, at)]) == changed, "a finding after the last clear is stored")
      try delete(at + 100)
      try require(try queue.ingest(warnings: [warning(at, at + 100)]) == unchanged, "a finding up to the clear is skipped")
      try require(try store.getForBoard(board).isEmpty, "the cleared warning stays gone")
      at += 1_000
    }
    try store.delete(board, "cell-spread", clearedAtMs: at)
    try store.delete(board, "cell-spread", clearedAtMs: at - 500)
    try require(
      try queue.ingest(warnings: [warning(at - 100, at)]) == unchanged,
      "a clean evaluation without a row still counts, and the stamp never moves back")
    try require(try queue.ingest(warnings: [warning(at, at + 1)]) == changed, "a later finding is stored")
    try BoardSettingsPersistence(writer: queue).tombstoneBoard(id: board, deletedAt: at + 50)
    let stamp = try queue.read { try BoardWarningStore.clearance($0, boardId: board, kind: "cell-spread") }
    try require(stamp == at + 50, "deleting the Board stamps its warnings")
  }

  do {
    let queue = try migrated()
    let settings = BoardSettingsPersistence(writer: queue)
    func odometer(_ meters: Double, _ at: Int64) -> StandaloneLastOdometer { StandaloneLastOdometer(meters: meters, at: at) }
    try require(try queue.ingest(battery: battery(80, nil, 500), odometer: odometer(1_000, 500)) == changed, "stats are a change")
    try require(try queue.setting("lastBattery")?.value["voltage"] is NSNull, "a missing voltage is stored as null")
    for at: Int64 in [400, 500] {
      try require(try queue.ingest(battery: battery(10, 60, at), odometer: odometer(1, at)) == unchanged, "older stats are ignored")
    }
    try require(
      try !settings.saveNewerLastBattery(boardId: board, percent: 5, voltage: 50, atMs: 499, nowMs: now), "the live path is newer-only too")
    try require(try queue.ingest(battery: battery(70, 71.5, now + 99_999), odometer: odometer(2_000, 600)) == changed, "newer stats win")
    let stored = try queue.setting("lastBattery")
    try require(
      stored?.value["percent"] as? Double == 70 && stored?.value["voltage"] as? Double == 71.5 && stored?.value["at"] as? Int64 == now
        && stored?.updatedAt == now, "a future time is clamped to now")
    let meters = try queue.setting("lastOdometer")?.value
    try require(meters?["meters"] as? Double == 2_000 && meters?["at"] as? Int64 == 600, "the odometer keeps its own time")
    for unusable in ["{\"percent\":1,\"at\":\(now + 5)}", "oops"] {
      try settings.saveBoardSetting(PersistedBoardSetting(boardId: board, key: "lastBattery", valueJson: unusable, updatedAt: 1))
      try require(try queue.ingest(battery: battery(60, 70, 700)) == changed, "an unusable stored time does not block")
    }
  }

  do {
    let queue = try migrated()
    let stats = battery(80, 70, 500)
    try require(try queue.ingest(warnings: [warning(1, 2)], battery: stats, owner: "gone") == unchanged, "an unknown Board gets no state")
    try require(
      try queue.ingest([fault("f", t0, owner: "gone")], warnings: [warning(1, 2)], battery: stats, owner: "gone") == changed,
      "an unknown Board keeps its faults")
    try require(try queue.long("SELECT deleted_at IS NOT NULL FROM boards WHERE id = 'gone'") == 1, "the placeholder Board is hidden")
    try require(try queue.fault("f") != nil, "the fault is stored")
    try require(try BoardWarningStore(dbWriter: queue).getForBoard("gone").isEmpty, "no warning on a hidden Board")
    try require(try queue.setting("lastBattery", owner: "gone") == nil, "no stats on a hidden Board")
  }

  do {
    let queue = try migrated()
    let results = [
      try queue.ingest([fault("", t0)]),
      try queue.ingest([fault("f", t0, owner: "board-b")]),
      try queue.ingest(captures: [capture(" ", t0)]),
      try queue.ingest(warnings: [warning(1, 2, "not json")]),
      try queue.ingest(battery: battery(.nan, nil, 1)),
      try queue.ingest(odometer: StandaloneLastOdometer(meters: -1, at: 1)),
      try queue.ingest([fault("f", Int64.max)]),
      try queue.ingest([fault("f", t0, -1)]),
      try queue.ingest(captures: [capture("f", MAX_SYNC_WIRE_MS + 1)]),
      try queue.ingest(warnings: [warning(-1, 2)]),
      try queue.ingest(battery: battery(1, nil, Int64.max)),
      try queue.ingest(odometer: StandaloneLastOdometer(meters: 1, at: -1)),
    ]
    for (index, result) in results.enumerated() {
      guard case .rejected = result else { throw Failure(description: "unusable state \(index) was not rejected") }
    }
    try queue.write {
      try $0.execute(sql: "CREATE TRIGGER fail_stats BEFORE INSERT ON board_settings BEGIN SELECT RAISE(ABORT, 'full'); END")
    }
    var failed = false
    do {
      _ = try queue.ingest([fault("f", t0)], captures: [capture("f", t0)], warnings: [warning(1, 2)], battery: battery(1, nil, 1))
    } catch is DatabaseError {
      failed = true
    }
    try require(failed, "the failure must surface")
    for table in ["vesc_fault_occurrences", "vesc_fault_captures", "vesc_fault_capture_samples", "board_warnings", "external_ingest_batches"] {
      try require(try queue.long("SELECT COUNT(*) FROM \(table)") == 0, "\(table) rolls back")
    }
  }

  do {
    let queue = try migrated()
    let store = VescFaultStore(dbWriter: queue)
    for (id, lastObservedAtMs) in [("live", t0 + 100), ("orphan", t0 + 100), ("recent", now - 1_000), ("ahead", Int64.max)] {
      try store.upsert(fault(id, lastObservedAtMs))
    }
    let telemetry = [try chunk(board, [watchSample(t0 + 5_000)]), try chunk(board, [watchSample(now + 5_000)])]
    _ = try queue.ingest(telemetry: telemetry, liveFaultId: { $0 == board ? "live" : nil })
    try require(try queue.fault("orphan")?.clearedAtMs == t0 + 5_000, "an orphan closes beside a live fault")
    for id in ["live", "recent", "ahead"] { try require(try queue.fault(id)?.clearedAtMs == nil, "\(id) stays open") }
    try require(try queue.ingest() == changed, "a later batch closes it once the session is gone")
    try require(try queue.fault("live")?.clearedAtMs == t0 + 5_000, "the former live fault closes at its first sample")
    try require(try queue.fault("recent")?.clearedAtMs == nil, "a future sample never closes a fault")
  }

  do {
    let queue = try migrated()
    let store = BoardWarningStore(dbWriter: queue)
    try require(try queue.ingest(warnings: [warning(now + 100, now + 500)]) == changed, "a future finding is stored")
    let stored = try store.getForBoard(board).first
    try require(stored?.firstDetectedAtMs == now && stored?.lastDetectedAtMs == now, "future detections clamp to now")
    try store.delete(board, "cell-spread", clearedAtMs: now)
    try require(try queue.ingest(warnings: [warning(now - 100, now + 900)]) == unchanged, "a clear blocks a future finding")
    try require(try store.getForBoard(board).isEmpty, "the cleared warning stays gone")
  }

  do {
    let queue = try migrated()
    _ = try queue.ingest(warnings: [warning(100, 200)])
    try BoardWarningStore(dbWriter: queue).delete(board, "cell-spread", clearedAtMs: 300)
    try TelemetryMaintenancePersistence(writer: queue).clear(protectedRanges: [], nowMs: now)
    let stamp = try queue.read { try BoardWarningStore.clearance($0, boardId: board, kind: "cell-spread") }
    try require(stamp == 300, "Clear All keeps the clearance")
    try require(try queue.ingest(warnings: [warning(250, 300)]) == unchanged, "Clear All does not unblock a stale finding")
    try require(try queue.ingest(warnings: [warning(250, 301)]) == changed, "a finding after the clear is stored")
  }

  do {
    let queue = try migrated()
    var clock = t0 + 2_000
    let tracker = VescFaultOccurrenceTracker(store: VescFaultStore(dbWriter: queue), now: { clock }, newId: { "phone" })
    let finalBatch = [fault("watch", t0 + 100)]
    let finalTelemetry = [try chunk(board, [watchSample(t0 - 1_000), watchSample(t0 - 500)])]
    tracker.adopt(fault("watch", t0 + 100))
    try require(
      try queue.ingest(finalBatch, telemetry: finalTelemetry, isRecording: true) == .deferred,
      "the final watch batch waits while the phone records")
    tracker.onActiveFault(boardId: board, code: 9)
    clock = t0 + 4_000
    tracker.onActiveFault(boardId: board, code: 9)
    _ = try queue.ingest(finalBatch, telemetry: finalTelemetry, liveFaultId: { tracker.openFaultId(boardId: $0) })
    tracker.refresh(boardId: board)
    clock = t0 + 6_000
    tracker.onActiveFault(boardId: board, code: 9)
    clock = t0 + 7_000
    tracker.onFaultCleared(boardId: board)
    _ = try queue.ingest(finalBatch)
    try require(
      try VescFaultStore(dbWriter: queue).getForBoard(board) == [fault("watch", t0 + 7_000, t0 + 7_000)],
      "a taken over fault stays one row")
  }
}
