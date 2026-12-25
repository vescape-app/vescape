import Foundation
import GRDB
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalBoardStatePersistence.kt `ExternalBoardState`
struct ExternalBoardState {
  let boardId: String
  var faults: [VescFaultOccurrence] = []
  var captures: [StandaloneFaultCapture] = []
  var warnings: [StandaloneBoardWarning] = []
  var lastBattery: StandaloneLastBattery?
  var lastOdometer: StandaloneLastOdometer?

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalBoardStatePersistence.kt `times`
  var times: [Int64] {
    var times = [lastBattery?.at, lastOdometer?.at].compactMap { $0 }
    for fault in faults { times += [fault.occurredAtMs, fault.lastObservedAtMs, fault.clearedAtMs].compactMap { $0 } }
    for item in captures { times += [item.capture.startedAtMs, item.capture.openedAtMs] + item.samples.map(\.capturedAtMs) }
    for warning in warnings { times += [warning.firstDetectedAtMs, warning.lastDetectedAtMs] }
    return times
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalBoardStatePersistence.kt `requireValid`
  func requireValid() throws {
    guard isWireKey(boardId) else { throw ChunkFormatError(description: "invalid board id") }
    guard times.allSatisfy({ (0...MAX_SYNC_WIRE_MS).contains($0) }) else {
      throw ChunkFormatError(description: "invalid board state time")
    }
    guard faults.allSatisfy({ isWireKey($0.id) && $0.boardId == boardId }) else { throw ChunkFormatError(description: "invalid fault") }
    guard captures.allSatisfy({ isWireKey($0.capture.occurrenceId) && $0.capture.boardId == boardId }) else {
      throw ChunkFormatError(description: "invalid fault capture")
    }
    guard warnings.allSatisfy({ isWireKey($0.kind) && isWarningPayload($0.payloadJson) }) else {
      throw ChunkFormatError(description: "invalid board warning")
    }
    if let lastBattery, !lastBattery.percent.isFinite || lastBattery.voltage?.isFinite == false {
      throw ChunkFormatError(description: "invalid battery")
    }
    if let lastOdometer, !lastOdometer.meters.isFinite || lastOdometer.meters < 0 {
      throw ChunkFormatError(description: "invalid odometer")
    }
  }
}

private func isWarningPayload(_ payloadJson: String) -> Bool {
  payloadJson.utf16.count <= MAX_MARKER_MESSAGE_LENGTH
    // intentional-suppression: invalid JSON returns false and the caller rejects the batch as an invalid board warning
    && (try? JSONSerialization.jsonObject(with: Data(payloadJson.utf8))) is [String: Any]
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalBoardStatePersistence.kt `mergeBoardState`
func mergeBoardState(
  _ db: Database, _ state: ExternalBoardState, nowMs: Int64, liveFaultId: (_ boardId: String) -> String?
) throws -> Bool {
  let boardId = state.boardId
  if !state.faults.isEmpty || !state.captures.isEmpty { try ensureBoard(db, boardId) }
  var changes = try state.faults.filter { try VescFaultStore.upsert(db, $0) }.count
  changes += try state.captures.filter { try VescFaultCaptureStore.merge(db, $0) }.count
  changes += try closeOrphanFaults(db, boardId: boardId, nowMs: nowMs, liveFaultId: liveFaultId)
  guard let board = try PersistedBoard.fetch(db, id: boardId), board.deletedAt == nil else { return changes > 0 }
  changes += try state.warnings.filter { try BoardWarningStore.merge(db, boardId: boardId, $0, nowMs: nowMs) }.count
  if let battery = state.lastBattery,
    try BoardSettingsPersistence.saveNewerLastBattery(
      db, boardId: boardId, percent: battery.percent, voltage: battery.voltage, atMs: battery.at, nowMs: nowMs) {
    changes += 1
  }
  if let odometer = state.lastOdometer,
    try BoardSettingsPersistence.saveNewerLastOdometer(db, boardId: boardId, meters: odometer.meters, atMs: odometer.at, nowMs: nowMs) {
    changes += 1
  }
  return changes > 0
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalBoardStatePersistence.kt `closeOrphanFaults`
private func closeOrphanFaults(
  _ db: Database, boardId: String, nowMs: Int64, liveFaultId: (_ boardId: String) -> String?
) throws -> Int {
  let liveId = liveFaultId(boardId)
  return try VescFaultStore.open(db, boardId: boardId).filter { fault in
    guard fault.id != liveId,
      let normalAtMs = try firstSampleBetween(db, boardId: boardId, afterMs: fault.lastObservedAtMs, throughMs: nowMs)
    else { return false }
    return try VescFaultStore.updateLifecycle(db, id: fault.id, lastObservedAtMs: fault.lastObservedAtMs, clearedAtMs: normalAtMs)
  }.count
}

private func firstSampleBetween(_ db: Database, boardId: String, afterMs: Int64, throughMs: Int64) throws -> Int64? {
  if afterMs >= throughMs { return nil }
  do {
    return try telemetryFrameRows(
      db, fromMs: afterMs + 1, toMs: throughMs, boardId: boardId, allBoards: false, limit: 1).first?["captured_at_ms"]
  } catch is ChunkFormatError {
    return nil
  }
}
