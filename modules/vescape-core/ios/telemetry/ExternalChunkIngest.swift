import Foundation
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalChunkIngest.kt `ExternalChunkIngest`
enum ExternalChunkIngest {
  private static let drainQueue = DispatchQueue(label: "app.vescape.external-batches", qos: .utility)
  private static let ackLock = NSLock()
  private static var ackListener: ((BatchAck) -> Void)?

  static var onAck: ((BatchAck) -> Void)? {
    get { ackLock.withLock { ackListener } }
    set { ackLock.withLock { ackListener = newValue } }
  }

  private static let staging = ExternalBatchStaging(
    directory: stagingDirectory,
    writer: { try VescapeDatabase.requirePool() },
    fence: .process,
    isBlocked: isBlocked,
    liveFaultId: { VescFaultCoordinator.shared.liveFaultId(boardId: $0) },
    nowMs: telemetryNowMs,
    reportFailure: report,
    onChanged: { boardId in
      refreshBoardState(boardId)
      MaintenanceRunner.shared.notifyHistoryChanged()
      MaintenanceRunner.shared.trigger("external_chunks")
      SyncCoordinator.shared.notifyDataChanged()
    }
  )

  static func start() {
    RecordingStorageFailure.observeRecovery { requestDrain() }
    requestDrain()
  }

  static func transferTicket() throws -> String {
    try externalIngestEpoch(VescapeDatabase.requirePool())
  }

  static func ingest(ticket: String, batch: StandaloneRideBatch) throws -> BatchAck {
    let telemetry = TelemetryRepository.shared
    if !isBlocked() { telemetry.flushBlocking() }
    let ack = try staging.receive(epoch: ticket, batch: batch)
    if ack.status == .staged || ack.status == .committed { requestDrain() }
    return ack
  }

  static func requestDrain() {
    drainQueue.async {
      let telemetry = TelemetryRepository.shared
      if isBlocked() { return }
      telemetry.flushBlocking()
      do {
        try staging.drain { onAck?($0) }
      } catch {
        report("external_batch_drain", error)
      }
    }
  }

  static func discardFenced() -> [BatchAck] {
    do {
      return try staging.discardFenced()
    } catch {
      report("external_batch_discard", error)
      return []
    }
  }

  static func dispatch(_ acks: [BatchAck]) { acks.forEach { onAck?($0) } }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalChunkIngest.kt `refreshBoardState`
  private static func refreshBoardState(_ boardId: String) {
    AppDataRepository.notifyDataChanged(.boards, triggerSync: false)
    DispatchQueue.main.async {
      VescFaultCoordinator.shared.refresh(boardId: boardId)
      BoardWarningRegistry.shared.refresh(boardId)
    }
  }

  private static func isBlocked() -> Bool { SyncCoordinator.shared.isRidingSamples() || RecordingStorageFailure.value() != nil }

  private static func report(_ operation: String, _ error: Error) {
    RecordingStorageFailure.report(operation: operation, category: "write_failed", error: error)
  }

  private static func stagingDirectory() throws -> URL {
    var directory = try FileManager.default.url(
      for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true
    ).appendingPathComponent("external-batches", isDirectory: true)
    if !FileManager.default.fileExists(atPath: directory.path) {
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try directory.setResourceValues(values)
    }
    return directory
  }
}
