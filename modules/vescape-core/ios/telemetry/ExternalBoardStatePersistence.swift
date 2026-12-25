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

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalBoardStatePersistence.kt `requireValid`
  func requireValid() throws {
    guard isWireKey(boardId) else { throw ChunkFormatError(description: "invalid board id") }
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
func mergeBoardState(_ db: Database, _ state: ExternalBoardState, nowMs: Int64) throws -> Bool {
  let boardId = state.boardId
  if !state.faults.isEmpty || !state.captures.isEmpty { try ensureBoard(db, boardId) }
  var changes = try state.faults.filter { try VescFaultStore.upsert(db, $0) }.count
  changes += try state.captures.filter { try VescFaultCaptureStore.merge(db, $0) }.count
  changes += try closeOrphanFaults(db, boardId: boardId)
  guard let board = try PersistedBoard.fetch(db, id: boardId), board.deletedAt == nil else { return changes > 0 }
  changes += try state.warnings.filter { try BoardWarningStore.merge(db, boardId: boardId, $0) }.count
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
private func closeOrphanFaults(_ db: Database, boardId: String) throws -> Int {
  try VescFaultStore.open(db, boardId: boardId).filter { fault in
    guard let normalAtMs = try firstSampleAfter(db, boardId: boardId, afterMs: fault.lastObservedAtMs) else { return false }
    return try VescFaultStore.updateLifecycle(db, id: fault.id, lastObservedAtMs: fault.lastObservedAtMs, clearedAtMs: normalAtMs)
  }.count
}

private func firstSampleAfter(_ db: Database, boardId: String, afterMs: Int64) throws -> Int64? {
  do {
    return try telemetryFrameRows(
      db, fromMs: afterMs + 1, toMs: Int64.max, boardId: boardId, allBoards: false, limit: 1).first?["captured_at_ms"]
  } catch is ChunkFormatError {
    return nil
  }
}
