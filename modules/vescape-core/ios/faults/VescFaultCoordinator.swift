import Foundation
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/faults/VescFaultCoordinator.kt
final class VescFaultCoordinator {
  static let observationWriteIntervalMs: Int64 = VescFaultOccurrenceTracker.observationWriteIntervalMs

  static let shared = VescFaultCoordinator(store: VescFaultStore.shared)

  private let tracker: VescFaultOccurrenceTracker
  private let linkLock = NSLock()
  private var linkedBoard: String?

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/faults/VescFaultCoordinator.kt `linkedBoardId`
  var linkedBoardId: String? {
    get { linkLock.withLock { linkedBoard } }
    set { linkLock.withLock { linkedBoard = newValue } }
  }

  var onChange: ((String, [VescFaultOccurrence]) -> Void)? {
    get { tracker.onChange }
    set { tracker.onChange = newValue }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/faults/VescFaultCoordinator.kt `onOccurrenceOpened`
  var onOccurrenceOpened: ((VescFaultOccurrence) -> Void)? {
    get { tracker.onOccurrenceOpened }
    set { tracker.onOccurrenceOpened = newValue }
  }

  var collectionEnabled: Bool {
    get { tracker.collectionEnabled }
    set { tracker.collectionEnabled = newValue }
  }

  init(
    store: VescFaultStoring,
    now: @escaping () -> Int64 = { telemetryNowMs() },
    newId: @escaping () -> String = { UUID().uuidString }
  ) {
    self.tracker = VescFaultOccurrenceTracker(
      store: store,
      now: now,
      newId: newId,
      onReadError: { operation, error in
        RecordingStorageFailure.reportRead(operation: operation, error: error)
      },
      onWriteError: { operation, error in
        RecordingStorageFailure.report(operation: operation, category: "write_failed", error: error)
      }
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/faults/VescFaultCoordinator.kt `liveFaultId`
  func liveFaultId(boardId: String) -> String? { linkedBoardId == boardId ? tracker.openFaultId(boardId: boardId) : nil }

  func onActiveFault(boardId: String, code: Int) {
    tracker.onActiveFault(boardId: boardId, code: code)
  }

  func onFaultCleared(boardId: String) {
    tracker.onFaultCleared(boardId: boardId)
  }

  func setDismissed(id: String, dismissed: Bool) throws {
    try tracker.setDismissed(id: id, dismissed: dismissed)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/faults/VescFaultCoordinator.kt `adopt`
  func adopt(_ occurrence: VescFaultOccurrence) {
    tracker.adopt(occurrence)
  }

  func refresh(boardId: String) {
    tracker.refresh(boardId: boardId)
  }

  func allFaults() throws -> [VescFaultOccurrence] {
    try tracker.allFaults()
  }

  func emitSnapshot() {
    tracker.emitSnapshot()
  }
}
