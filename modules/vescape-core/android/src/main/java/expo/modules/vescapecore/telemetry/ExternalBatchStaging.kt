package expo.modules.vescapecore.telemetry

import androidx.sqlite.SQLiteException
import app.vescape.core.recording.ChunkFormatException
import app.vescape.core.standalone.BatchAck
import app.vescape.core.standalone.BatchAckStatus
import app.vescape.core.standalone.StandaloneRideBatch
import app.vescape.core.standalone.StandaloneRideBatchCodec
import app.vescape.core.standalone.StandaloneWireException
import app.vescape.core.standalone.withoutPrivacyZones
import expo.modules.vescapecore.database.DatabaseReplacementFence
import expo.modules.vescapecore.database.VescapeDao
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException
import java.security.MessageDigest
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

private const val STAGED_SUFFIX = ".json"

/** @parity /modules/vescape-core/ios/telemetry/ExternalBatchStaging.swift `ExternalBatchStaging` */
internal class ExternalBatchStaging(
  private val directory: File,
  private val dao: () -> VescapeDao,
  private val fence: DatabaseReplacementFence,
  private val isBlocked: () -> Boolean,
  private val liveFaultId: (boardId: String) -> String?,
  private val nowMs: () -> Long,
  private val reportFailure: (operation: String, error: Exception) -> Unit,
  private val onChanged: (boardId: String) -> Unit,
) {
  private val drainMutex = Mutex()

  suspend fun receive(epoch: String, batch: StandaloneRideBatch): BatchAck {
    val normalized = try {
      batch.normalizedForIngest()
    } catch (failure: ChunkFormatException) {
      return batch.ack(ExternalChunkIngestResult.Rejected(failure.message ?: "unreadable chunk"))
    } catch (failure: StandaloneWireException) {
      return batch.ack(ExternalChunkIngestResult.Rejected(failure.message ?: "unreadable batch"))
    }
    val result = try {
      fence.writeCurrent { merge(epoch, normalized) }.also { notifyIfChanged(it, normalized.boardId) }
    } catch (failure: SQLiteException) {
      reportFailure("external_batch_ingest", failure)
      ExternalChunkIngestResult.Deferred
    }
    return batch.ack(if (result == ExternalChunkIngestResult.Deferred) stage(epoch, normalized) else result)
  }

  suspend fun drain(onAck: (BatchAck) -> Unit) = drainMutex.withLock {
    if (isBlocked()) return@withLock
    fence.writeCurrent { discardFenced() }.forEach(onAck)
    val epoch = dao().externalIngestEpoch()
    for (file in File(directory, epoch).stagedFiles().sortedBy { it.lastModified() }) {
      var merged: ExternalChunkIngestResult? = null
      var changedBoardId: String? = null
      val batch = try {
        fence.writeCurrent {
          readStaged(file)?.also { batch ->
            changedBoardId = batch.boardId
            val result = merge(epoch, batch).also { merged = it }
            if (result != ExternalChunkIngestResult.Deferred && result !is ExternalChunkIngestResult.Blocked) delete(file)
          }
        }
      } finally {
        merged?.let { result -> changedBoardId?.let { notifyIfChanged(result, it) } }
      }
      val result = merged ?: continue
      if (result == ExternalChunkIngestResult.Deferred) return@withLock
      batch?.let { onAck(it.ack(result)) }
    }
  }

  suspend fun discardFenced(): List<BatchAck> {
    val epoch = dao().externalIngestEpoch()
    File(directory, epoch).listFiles().orEmpty().filter { !it.name.endsWith(STAGED_SUFFIX) }.forEach(::delete)
    return directory.listFiles().orEmpty().filter { it.name != epoch }.flatMap { fenced ->
      val batchIds = fenced.stagedFiles().mapNotNull { readStaged(it)?.batchId }
      dao().recordExternalBatches(batchIds, ExternalBatchOutcome.Fenced, nowMs())
      if (!fenced.deleteRecursively()) throw IOException("Could not delete fenced batches")
      batchIds.map { BatchAck(batchId = it, status = BatchAckStatus.FENCED) }
    }
  }

  private suspend fun merge(epoch: String, batch: StandaloneRideBatch): ExternalChunkIngestResult =
    ingestExternalChunks(dao, epoch, batch.toExternalChunkBatch(), nowMs(), liveFaultId, isBlocked)

  private fun notifyIfChanged(result: ExternalChunkIngestResult, boardId: String) {
    if (result == ExternalChunkIngestResult.Committed(true)) onChanged(boardId)
  }

  private suspend fun stage(epoch: String, batch: StandaloneRideBatch): ExternalChunkIngestResult = fence.writeCurrent {
    val dao = dao()
    dao.recordedExternalBatch(batch.batchId)?.let { return@writeCurrent it }
    if (dao.storedExternalIngestEpoch() != epoch) {
      try {
        dao.recordExternalBatches(listOf(batch.batchId), ExternalBatchOutcome.Fenced, nowMs())
      } catch (failure: SQLiteException) {
        reportFailure("external_batch_fence", failure)
      }
      ExternalChunkIngestResult.Fenced
    } else {
      val bytes = StandaloneRideBatchCodec.encode(batch.withoutPrivacyZones(dao.enabledPrivacyZones()))
      val target = File(File(directory, epoch), batch.batchId.sha256() + STAGED_SUFFIX)
      target.parentFile?.mkdirs()
      val pending = File(target.path + ".tmp")
      FileOutputStream(pending).use { it.write(bytes); it.fd.sync() }
      if (!pending.renameTo(target)) throw IOException("Could not stage batch")
      ExternalChunkIngestResult.Deferred
    }
  }

  private fun readStaged(file: File): StandaloneRideBatch? {
    val bytes = try {
      file.readBytes()
    } catch (_: FileNotFoundException) {
      return null
    }
    return try {
      StandaloneRideBatchCodec.decode(bytes)
    } catch (failure: StandaloneWireException) {
      reportFailure("external_batch_read", failure)
      delete(file)
      null
    }
  }

  private fun delete(file: File) {
    if (!file.delete() && file.exists()) throw IOException("Could not delete staged batch")
  }
}

private fun File.stagedFiles(): List<File> = listFiles().orEmpty().filter { it.name.endsWith(STAGED_SUFFIX) }

private fun String.sha256(): String =
  MessageDigest.getInstance("SHA-256").digest(toByteArray()).joinToString("") { "%02x".format(it) }

private fun StandaloneRideBatch.ack(result: ExternalChunkIngestResult): BatchAck = when (result) {
  is ExternalChunkIngestResult.Committed -> BatchAck(batchId = batchId, status = BatchAckStatus.COMMITTED)
  ExternalChunkIngestResult.Deferred -> BatchAck(batchId = batchId, status = BatchAckStatus.STAGED)
  ExternalChunkIngestResult.Fenced -> BatchAck(batchId = batchId, status = BatchAckStatus.FENCED)
  is ExternalChunkIngestResult.Rejected -> BatchAck(batchId = batchId, status = BatchAckStatus.REJECTED, reason = result.reason)
  is ExternalChunkIngestResult.Blocked -> BatchAck(batchId = batchId, status = BatchAckStatus.BLOCKED, reason = result.reason)
}
