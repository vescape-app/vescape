package expo.modules.vescapecore.telemetry

import expo.modules.vescapecore.database.ExternalIngestBatchEntity
import expo.modules.vescapecore.database.VescapeDao

/** @parity /modules/vescape-core/ios/telemetry/ExternalIngestLedger.swift `EXTERNAL_INGEST_EPOCH_KEY` */
internal const val EXTERNAL_INGEST_EPOCH_KEY = "externalIngest.epoch"

/** @parity /modules/vescape-core/ios/telemetry/ExternalIngestLedger.swift `rotateExternalIngestEpoch` */
internal const val ROTATE_EXTERNAL_INGEST_EPOCH_SQL =
  "INSERT OR REPLACE INTO app_settings (key, value_json, updated_at) " +
    "VALUES ('$EXTERNAL_INGEST_EPOCH_KEY', '\"' || lower(hex(randomblob(16))) || '\"', 0)"

/** @parity /modules/vescape-core/ios/telemetry/ExternalIngestLedger.swift `EXTERNAL_INGEST_BATCH_RETENTION_MS` */
internal const val EXTERNAL_INGEST_BATCH_RETENTION_MS = 90L * 24 * 60 * 60 * 1_000

/** @parity /modules/vescape-core/ios/telemetry/ExternalIngestLedger.swift `ExternalBatchOutcome` */
internal enum class ExternalBatchOutcome(val stored: String) {
  Committed("committed"),
  Fenced("fenced"),
}

/** @parity /modules/vescape-core/ios/telemetry/ExternalIngestLedger.swift `storedExternalIngestEpoch` */
internal suspend fun VescapeDao.storedExternalIngestEpoch(): String? = getAppSetting(EXTERNAL_INGEST_EPOCH_KEY)?.valueJson?.trim('"')

/** @parity /modules/vescape-core/ios/telemetry/ExternalIngestLedger.swift `ensureExternalIngestEpoch` */
internal suspend fun VescapeDao.ensureExternalIngestEpochImpl(): String {
  storedExternalIngestEpoch()?.let { return it }
  rotateExternalIngestEpoch()
  return storedExternalIngestEpoch()!!
}

/** @parity /modules/vescape-core/ios/telemetry/ExternalIngestLedger.swift `recordedExternalBatch` */
internal suspend fun VescapeDao.recordedExternalBatch(batchId: String): ExternalChunkIngestResult? =
  when (externalBatchOutcome(batchId)) {
    ExternalBatchOutcome.Committed.stored -> ExternalChunkIngestResult.Committed(false)
    ExternalBatchOutcome.Fenced.stored -> ExternalChunkIngestResult.Fenced
    else -> null
  }

/** @parity /modules/vescape-core/ios/telemetry/ExternalIngestLedger.swift `refuseExternalBatch` */
internal suspend fun VescapeDao.refuseExternalBatch(batchId: String, epoch: String, nowMs: Long): ExternalChunkIngestResult? {
  recordedExternalBatch(batchId)?.let { return it }
  if (ensureExternalIngestEpochImpl() == epoch) return null
  recordExternalBatches(listOf(batchId), ExternalBatchOutcome.Fenced, nowMs)
  return ExternalChunkIngestResult.Fenced
}

/** @parity /modules/vescape-core/ios/telemetry/ExternalIngestLedger.swift `recordExternalBatches` */
internal suspend fun VescapeDao.recordExternalBatches(batchIds: List<String>, outcome: ExternalBatchOutcome, nowMs: Long) =
  insertExternalIngestBatches(batchIds.map { ExternalIngestBatchEntity(it, outcome.stored, nowMs) })

/** @parity /modules/vescape-core/ios/telemetry/ExternalIngestLedger.swift `ExternalIngestLedgerPruneResult` */
internal data class ExternalIngestLedgerPruneResult(val deleted: Int, val yielded: Boolean)

/** @parity /modules/vescape-core/ios/telemetry/ExternalIngestLedger.swift `pruneExternalIngestLedger` */
internal suspend fun pruneExternalIngestLedger(scope: MaintenanceJobScope, gapMs: Long): ExternalIngestLedgerPruneResult {
  val deleted = scope.chunk { dao ->
    if (dao.activeRideStartMs(scope.nowMs(), gapMs) != null) null
    else dao.deleteExternalIngestBatchesBefore(scope.nowMs() - EXTERNAL_INGEST_BATCH_RETENTION_MS)
  } ?: return ExternalIngestLedgerPruneResult(0, true)
  return ExternalIngestLedgerPruneResult(deleted, false)
}
