import GRDB

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalIngestLedger.kt `EXTERNAL_INGEST_EPOCH_KEY`
let EXTERNAL_INGEST_EPOCH_KEY = "externalIngest.epoch"

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalIngestLedger.kt `EXTERNAL_INGEST_BATCH_RETENTION_MS`
let EXTERNAL_INGEST_BATCH_RETENTION_MS: Int64 = 90 * 24 * 60 * 60 * 1_000

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalIngestLedger.kt `ExternalBatchOutcome`
enum ExternalBatchOutcome: String {
  case committed
  case fenced
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalIngestLedger.kt `ROTATE_EXTERNAL_INGEST_EPOCH_SQL`
func rotateExternalIngestEpoch(_ db: Database) throws {
  try db.execute(
    sql: """
      INSERT OR REPLACE INTO app_settings (key, value_json, updated_at)
      VALUES (?, '"' || lower(hex(randomblob(16))) || '"', 0)
      """, arguments: [EXTERNAL_INGEST_EPOCH_KEY])
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalIngestLedger.kt `externalIngestEpochImpl`
func externalIngestEpoch(_ db: Database) throws -> String {
  func stored() throws -> String? {
    try String.fetchOne(db, sql: "SELECT value_json FROM app_settings WHERE key = ?", arguments: [EXTERNAL_INGEST_EPOCH_KEY])
  }
  if try stored() == nil { try rotateExternalIngestEpoch(db) }
  return try stored()!.trimmingCharacters(in: ["\""])
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalIngestLedger.kt `refuseExternalBatchImpl`
func refuseExternalBatch(_ db: Database, batchId: String, epoch: String, nowMs: Int64) throws -> ExternalChunkIngestResult? {
  let outcome = try String.fetchOne(db, sql: "SELECT outcome FROM external_ingest_batches WHERE batch_id = ?", arguments: [batchId])
  switch outcome.flatMap(ExternalBatchOutcome.init(rawValue:)) {
  case .committed: return .committed(changed: false)
  case .fenced: return .fenced
  case nil:
    if try externalIngestEpoch(db) == epoch { return nil }
    try recordExternalBatches(db, [batchId], .fenced, nowMs: nowMs)
    return .fenced
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalIngestLedger.kt `recordExternalBatches`
func recordExternalBatches(_ db: Database, _ batchIds: [String], _ outcome: ExternalBatchOutcome, nowMs: Int64) throws {
  for batchId in batchIds {
    try db.execute(
      sql: "INSERT OR IGNORE INTO external_ingest_batches (batch_id, outcome, recorded_at_ms) VALUES (?, ?, ?)",
      arguments: [batchId, outcome.rawValue, nowMs])
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalIngestLedger.kt `ExternalIngestLedgerPruneResult`
struct ExternalIngestLedgerPruneResult {
  let deleted: Int
  let yielded: Bool
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalIngestLedger.kt `pruneExternalIngestLedger`
func pruneExternalIngestLedger(_ scope: MaintenanceJobScope, gapMs: Int64) throws -> ExternalIngestLedgerPruneResult {
  let deleted: Int? = try scope.chunk { db in
    if try activeRideStartMs(db, nowMs: scope.nowMs(), gapMs: gapMs) != nil { return nil }
    try db.execute(
      sql: "DELETE FROM external_ingest_batches WHERE recorded_at_ms < ?",
      arguments: [scope.nowMs() - EXTERNAL_INGEST_BATCH_RETENTION_MS])
    return db.changesCount
  }
  return ExternalIngestLedgerPruneResult(deleted: deleted ?? 0, yielded: deleted == nil)
}
