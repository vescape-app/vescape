package expo.modules.vescapecore.telemetry

import android.content.Context
import expo.modules.vescapecore.database.DatabaseReplacementFence
import expo.modules.vescapecore.database.VescapeDatabase
import expo.modules.vescapecore.recording.RecordingStorageFailure
import expo.modules.vescapecore.sync.SyncCoordinator

/** @parity /modules/vescape-core/ios/telemetry/ExternalChunkIngest.swift `ExternalChunkIngest` */
internal object ExternalChunkIngest {
  fun transferTicket(): Long = DatabaseReplacementFence.process.ticket()

  suspend fun ingest(context: Context, ticket: Long, batch: ExternalChunkBatch): ExternalChunkIngestResult {
    val sync = SyncCoordinator.get(context)
    val isRecording = { sync.isRidingSamples() || RecordingStorageFailure.value() != null }
    if (isRecording()) return ExternalChunkIngestResult.Deferred
    TelemetryRepository.get(context).flushPending()
    val result = ingestExternalChunks({ VescapeDatabase.get(context).vescapeDao() }, DatabaseReplacementFence.process,
      ticket, batch, System.currentTimeMillis(), isRecording)
    if (result is ExternalChunkIngestResult.Committed && result.changed) {
      MaintenanceRunner.notifyHistoryChanged()
      MaintenanceRunner.trigger("external_chunks")
      sync.notifyDataChanged()
    }
    return result
  }
}
