package expo.modules.vescapecore.faults

import android.content.Context
import app.vescape.core.faults.VescFaultOccurrenceTracker
import expo.modules.vescapecore.database.VescapeDatabase
import expo.modules.vescapecore.database.VescFaultOccurrenceEntity
import expo.modules.vescapecore.recording.RecordingStorageFailure
import java.util.UUID

typealias VescFaultOccurrence = app.vescape.core.faults.VescFaultOccurrence
typealias VescFaultStore = app.vescape.core.faults.VescFaultStore

/**
 * @parity /modules/vescape-core/ios/faults/VescFaultCoordinator.swift
 */
class VescFaultCoordinator(
  store: VescFaultStore,
  now: () -> Long = { System.currentTimeMillis() },
  newId: () -> String = { UUID.randomUUID().toString() },
) {
  private val tracker = VescFaultOccurrenceTracker(
    store = store,
    now = now,
    newId = newId,
    onReadError = { operation, error -> RecordingStorageFailure.reportRead(operation, error) },
  )

  var collectionEnabled: Boolean
    get() = tracker.collectionEnabled
    set(value) {
      tracker.collectionEnabled = value
    }

  var onChange: ((boardId: String, faults: List<VescFaultOccurrence>) -> Unit)?
    get() = tracker.onChange
    set(value) {
      tracker.onChange = value
    }

  /**
   * @parity /modules/vescape-core/ios/faults/VescFaultCoordinator.swift `onOccurrenceOpened`
   */
  var onOccurrenceOpened: (suspend (VescFaultOccurrence) -> Unit)?
    get() = tracker.onOccurrenceOpened
    set(value) {
      tracker.onOccurrenceOpened = value
    }

  /** @parity /modules/vescape-core/ios/faults/VescFaultCoordinator.swift `linkedBoardId` */
  @Volatile
  var linkedBoardId: String? = null

  /** @parity /modules/vescape-core/ios/faults/VescFaultCoordinator.swift `liveFaultId` */
  fun liveFaultId(boardId: String): String? = if (linkedBoardId == boardId) tracker.openFaultId(boardId) else null

  suspend fun onActiveFault(boardId: String, code: Int) = tracker.onActiveFault(boardId, code)

  suspend fun onFaultCleared(boardId: String) = tracker.onFaultCleared(boardId)

  suspend fun setDismissed(id: String, dismissed: Boolean) = tracker.setDismissed(id, dismissed)

  /** @parity /modules/vescape-core/ios/faults/VescFaultCoordinator.swift `adopt` */
  suspend fun adopt(occurrence: VescFaultOccurrence) = tracker.adopt(occurrence)

  suspend fun refresh(boardId: String) = tracker.refresh(boardId)

  suspend fun allFaults(): List<VescFaultOccurrence> = tracker.allFaults()

  suspend fun emitSnapshot() = tracker.emitSnapshot()

  companion object {
    internal const val OBSERVATION_WRITE_INTERVAL_MS = VescFaultOccurrenceTracker.OBSERVATION_WRITE_INTERVAL_MS

    @Volatile
    private var instance: VescFaultCoordinator? = null

    fun get(context: Context): VescFaultCoordinator {
      return instance ?: synchronized(this) {
        instance ?: run {
          val appContext = context.applicationContext
          val dao = VescapeDatabase.get(appContext).vescapeDao()
          VescFaultCoordinator(store = RoomVescFaultStore(dao)).also { instance = it }
        }
      }
    }
  }
}

private fun VescFaultOccurrenceEntity.toModel(): VescFaultOccurrence = VescFaultOccurrence(
  id = id,
  boardId = boardId,
  code = code,
  occurredAtMs = occurredAtMs,
  lastObservedAtMs = lastObservedAtMs,
  clearedAtMs = clearedAtMs,
  dismissed = dismissed,
)

private class RoomVescFaultStore(
  private val dao: expo.modules.vescapecore.database.VescapeDao,
) : VescFaultStore {
  override suspend fun getForBoard(boardId: String): List<VescFaultOccurrence> =
    dao.getVescFaults(boardId).map { it.toModel() }

  override suspend fun getAll(): List<VescFaultOccurrence> = dao.getAllVescFaults().map { it.toModel() }

  override suspend fun openLive(boardId: String): VescFaultOccurrence? =
    dao.getOpenVescFault(boardId)?.toModel()

  override suspend fun upsert(occurrence: VescFaultOccurrence) {
    dao.upsertVescFault(occurrence.toEntity())
  }

  override suspend fun setDismissed(id: String, dismissed: Boolean): Boolean =
    dao.setVescFaultDismissed(id, dismissed) > 0
}
