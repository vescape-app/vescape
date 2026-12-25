import Foundation
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/faults/VescFaultCaptureCoordinator.kt
final class VescFaultCaptureCoordinator {
  static let preRollMs: Int64 = VescFaultCaptureTracker.preRollMs

  static let shared = VescFaultCaptureCoordinator(store: VescFaultCaptureStore.shared)

  var recentWindow: (() -> [[String: Any?]])? {
    didSet {
      tracker.recentSamples = recentWindow.map { provider in
        { provider().compactMap(VescFaultCaptureSample.fromLiveSample) }
      }
    }
  }

  private let tracker: VescFaultCaptureTracker

  init(store: VescFaultCaptureStoring, writeQueue: DispatchQueue? = DispatchQueue(label: "vescape.faultCapture.write")) {
    self.tracker = VescFaultCaptureTracker(
      store: store,
      persist: { work in
        guard let writeQueue else {
          work()
          return
        }
        writeQueue.async(execute: work)
      },
      onWriteError: { operation, error in
        RecordingStorageFailure.report(operation: operation, category: "write_failed", error: error)
      }
    )
  }

  func capturePast(occurrenceId: String, boardId: String, openedAtMs: Int64) {
    tracker.capturePast(occurrenceId: occurrenceId, boardId: boardId, openedAtMs: openedAtMs)
  }

  func setCollectionEnabled(_ enabled: Bool) {
    tracker.setCollectionEnabled(enabled)
  }

  func capture(_ occurrenceId: String) throws -> VescFaultCapture? {
    try tracker.capture(occurrenceId)
  }

  func samples(_ occurrenceId: String) throws -> [VescFaultCaptureSample] {
    try tracker.samples(occurrenceId)
  }
}
