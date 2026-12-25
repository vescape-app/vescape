import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalChunkIngest.kt `ExternalChunkIngest`
enum ExternalChunkIngest {
  static func transferTicket() -> Int64 { DatabaseReplacementFence.process.ticket() }

  static func ingest(ticket: Int64, batch: ExternalChunkBatch) throws -> ExternalChunkIngestResult {
    let isRecording = { SyncCoordinator.shared.isRidingSamples() || RecordingStorageFailure.value() != nil }
    if isRecording() { return .deferred }
    TelemetryRepository.shared.flushBlocking()
    let result = try ingestExternalChunks(
      writer: { try VescapeDatabase.requirePool() }, fence: .process, ticket: ticket, batch: batch, nowMs: telemetryNowMs(),
      isRecording: isRecording)
    if result == .committed(changed: true) {
      MaintenanceRunner.shared.notifyHistoryChanged()
      MaintenanceRunner.shared.trigger("external_chunks")
      SyncCoordinator.shared.notifyDataChanged()
    }
    return result
  }
}
