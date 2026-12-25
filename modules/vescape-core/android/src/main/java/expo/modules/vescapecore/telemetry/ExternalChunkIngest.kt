package expo.modules.vescapecore.telemetry

import android.content.Context
import app.vescape.core.standalone.BatchAck
import app.vescape.core.standalone.BatchAckStatus
import app.vescape.core.standalone.StandaloneRideBatch
import expo.modules.vescapecore.database.DatabaseReplacementFence
import expo.modules.vescapecore.database.VescapeDatabase
import expo.modules.vescapecore.faults.VescFaultCoordinator
import expo.modules.vescapecore.recording.RecordingStorageFailure
import expo.modules.vescapecore.service.BoardSessionHost
import expo.modules.vescapecore.sync.SyncCoordinator
import expo.modules.vescapecore.warnings.BoardWarningRegistry
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** @parity /modules/vescape-core/ios/telemetry/ExternalChunkIngest.swift `ExternalChunkIngest` */
internal object ExternalChunkIngest {
  private const val STAGING_DIRECTORY = "external-batches"
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  @Volatile private var staging: ExternalBatchStaging? = null

  @Volatile var onAck: ((BatchAck) -> Unit)? = null

  fun start(context: Context) {
    val appContext = context.applicationContext
    RecordingStorageFailure.observeRecovery { requestDrain(appContext) }
    requestDrain(appContext)
  }

  suspend fun transferTicket(context: Context): String = VescapeDatabase.get(context).vescapeDao().externalIngestEpoch()

  suspend fun ingest(context: Context, ticket: String, batch: StandaloneRideBatch): BatchAck = withContext(Dispatchers.IO) {
    val telemetry = TelemetryRepository.get(context)
    if (!isBlocked(context)) telemetry.flushPending()
    val ack = staging(context).receive(ticket, batch)
    if (ack.status == BatchAckStatus.STAGED || ack.status == BatchAckStatus.COMMITTED) requestDrain(context)
    ack
  }

  fun requestDrain(context: Context) {
    scope.launch {
      try {
        val telemetry = TelemetryRepository.get(context)
        if (isBlocked(context)) return@launch
        telemetry.flushPending()
        staging(context).drain { onAck?.invoke(it) }
      } catch (error: CancellationException) {
        throw error
      } catch (error: Exception) {
        report("external_batch_drain", error)
      }
    }
  }

  suspend fun discardFenced(context: Context): List<BatchAck> = try {
    staging(context).discardFenced()
  } catch (error: CancellationException) {
    throw error
  } catch (error: Exception) {
    report("external_batch_discard", error)
    emptyList()
  }

  fun dispatch(acks: List<BatchAck>) = acks.forEach { onAck?.invoke(it) }

  /** @parity /modules/vescape-core/ios/telemetry/ExternalChunkIngest.swift `refreshBoardState` */
  private fun refreshBoardState(context: Context, boardId: String) {
    AppDataRepository.notifyDataChanged(AppDataScope.BOARDS, triggerSync = false)
    scope.launch(BoardSessionHost.warningWriteDispatcher) {
      refreshing("external_batch_faults_refresh") { VescFaultCoordinator.get(context).refresh(boardId) }
      refreshing("external_batch_warnings_refresh") { BoardWarningRegistry.get(context).refresh(boardId) }
    }
  }

  private suspend fun refreshing(operation: String, refresh: suspend () -> Unit) {
    try {
      refresh()
    } catch (error: CancellationException) {
      throw error
    } catch (error: Exception) {
      RecordingStorageFailure.reportRead(operation, error)
    }
  }

  private fun isBlocked(context: Context) =
    SyncCoordinator.get(context).isRidingSamples() || RecordingStorageFailure.value() != null

  private fun report(operation: String, error: Exception) = RecordingStorageFailure.report(operation, "write_failed", error)

  private fun staging(context: Context): ExternalBatchStaging = staging ?: synchronized(this) {
    staging ?: context.applicationContext.let { appContext ->
      ExternalBatchStaging(
        directory = File(appContext.noBackupFilesDir, STAGING_DIRECTORY),
        dao = { VescapeDatabase.get(appContext).vescapeDao() },
        fence = DatabaseReplacementFence.process,
        isBlocked = { isBlocked(appContext) },
        liveFaultId = { boardId -> VescFaultCoordinator.get(appContext).liveFaultId(boardId) },
        nowMs = System::currentTimeMillis,
        reportFailure = ::report,
        onChanged = { boardId ->
          refreshBoardState(appContext, boardId)
          MaintenanceRunner.notifyHistoryChanged()
          MaintenanceRunner.trigger("external_chunks")
          SyncCoordinator.get(appContext).notifyDataChanged()
        },
      ).also { staging = it }
    }
  }
}
