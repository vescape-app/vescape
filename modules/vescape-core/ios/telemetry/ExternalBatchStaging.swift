import CryptoKit
import Foundation
import GRDB
import VescapeCore

private let stagedExtension = "json"

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalBatchStaging.kt `ExternalBatchStaging`
final class ExternalBatchStaging: @unchecked Sendable {
  private let directory: () throws -> URL
  private let writer: () throws -> any DatabaseWriter
  private let fence: DatabaseReplacementFence
  private let isBlocked: () -> Bool
  private let nowMs: () -> Int64
  private let reportFailure: (_ operation: String, _ error: Error) -> Void
  private let onChanged: () -> Void
  private let drainLock = NSLock()

  init(
    directory: @escaping () throws -> URL,
    writer: @escaping () throws -> any DatabaseWriter,
    fence: DatabaseReplacementFence,
    isBlocked: @escaping () -> Bool,
    nowMs: @escaping () -> Int64,
    reportFailure: @escaping (_ operation: String, _ error: Error) -> Void,
    onChanged: @escaping () -> Void
  ) {
    self.directory = directory
    self.writer = writer
    self.fence = fence
    self.isBlocked = isBlocked
    self.nowMs = nowMs
    self.reportFailure = reportFailure
    self.onChanged = onChanged
  }

  func receive(epoch: String, batch: StandaloneRideBatch) throws -> BatchAck {
    let normalized: StandaloneRideBatch
    do {
      normalized = try batch.normalizedForIngest()
    } catch let failure as ChunkFormatError {
      return batch.ack(.rejected(reason: failure.description))
    } catch let failure as StandaloneWireError {
      return batch.ack(.rejected(reason: String(describing: failure)))
    }
    let result: ExternalChunkIngestResult
    do {
      result = try merge(epoch: epoch, normalized)
    } catch let failure as DatabaseError {
      reportFailure("external_batch_ingest", failure)
      result = .deferred
    }
    return batch.ack(result == .deferred ? try stage(epoch: epoch, normalized) : result)
  }

  func drain(onAck: (BatchAck) -> Void) throws {
    drainLock.lock()
    defer { drainLock.unlock() }
    if isBlocked() { return }
    try fence.writeCurrent { try discardFenced() }.forEach(onAck)
    let epoch = try currentEpoch()
    for file in try stagedFiles(in: directory().appendingPathComponent(epoch)) {
      guard let batch = try readStaged(file) else { continue }
      let result = try merge(epoch: epoch, batch)
      switch result {
      case .deferred: return
      case .blocked: break
      case .committed, .fenced, .rejected: try delete(file)
      }
      onAck(batch.ack(result))
    }
  }

  func discardFenced() throws -> [BatchAck] {
    let epoch = try currentEpoch()
    var acks: [BatchAck] = []
    for fenced in try contents(of: directory()) where fenced.lastPathComponent != epoch {
      let batchIds = try stagedFiles(in: fenced).compactMap { try readStaged($0)?.batchId }
      try writer().write { try recordExternalBatches($0, batchIds, .fenced, nowMs: nowMs()) }
      try delete(fenced)
      acks += batchIds.map { BatchAck(batchId: $0, status: .fenced) }
    }
    return acks
  }

  private func currentEpoch() throws -> String { try writer().write { try externalIngestEpoch($0) } }

  private func merge(epoch: String, _ batch: StandaloneRideBatch) throws -> ExternalChunkIngestResult {
    let result = try ingestExternalChunks(
      writer: writer, fence: fence, epoch: epoch, batch: batch.externalChunkBatch, nowMs: nowMs(), isRecording: isBlocked)
    if result == .committed(changed: true) { onChanged() }
    return result
  }

  private func stage(epoch: String, _ batch: StandaloneRideBatch) throws -> ExternalChunkIngestResult {
    try fence.writeCurrent {
      let (refused, zones) = try writer().write { db in
        (try refuseExternalBatch(db, batchId: batch.batchId, epoch: epoch, nowMs: nowMs()), try enabledPrivacyZones(db))
      }
      if let refused { return refused }
      let bytes = try StandaloneRideBatchCodec.encode(batch.withoutPrivacyZones(zones))
      let folder = try directory().appendingPathComponent(epoch)
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      let name = SHA256.hash(data: Data(batch.batchId.utf8)).map { String(format: "%02x", $0) }.joined()
      try bytes.write(to: folder.appendingPathComponent(name).appendingPathExtension(stagedExtension), options: .atomic)
      return .deferred
    }
  }

  private func readStaged(_ file: URL) throws -> StandaloneRideBatch? {
    let bytes: Data
    do {
      bytes = try Data(contentsOf: file)
    } catch CocoaError.fileReadNoSuchFile {
      return nil
    }
    do {
      return try StandaloneRideBatchCodec.decode(bytes)
    } catch {
      reportFailure("external_batch_read", error)
      try delete(file)
      return nil
    }
  }

  private func delete(_ file: URL) throws {
    do {
      try FileManager.default.removeItem(at: file)
    } catch CocoaError.fileNoSuchFile {
      return
    }
  }

  private func stagedFiles(in folder: URL) throws -> [URL] {
    try contents(of: folder).filter { $0.pathExtension == stagedExtension }.map { file in
      (file, try file.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate ?? .distantPast)
    }.sorted { $0.1 < $1.1 }.map(\.0)
  }

  private func contents(of folder: URL) throws -> [URL] {
    guard FileManager.default.fileExists(atPath: folder.path) else { return [] }
    return try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey])
  }
}

extension StandaloneRideBatch {
  fileprivate func ack(_ result: ExternalChunkIngestResult) -> BatchAck {
    switch result {
    case .committed: BatchAck(batchId: batchId, status: .committed)
    case .deferred: BatchAck(batchId: batchId, status: .staged)
    case .fenced: BatchAck(batchId: batchId, status: .fenced)
    case .rejected(let reason): BatchAck(batchId: batchId, status: .rejected, reason: reason)
    case .blocked(let reason): BatchAck(batchId: batchId, status: .blocked, reason: reason)
    }
  }
}
