package app.vescape.core.faults

import java.util.UUID
import kotlin.coroutines.cancellation.CancellationException

/**
 * @parity /modules/vescape-core/core/swift/faults/VescFaultOccurrenceTracker.swift
 * @platform-diff Kotlin lets store write errors propagate to the host coroutine launcher, while
 * Swift catches and forwards them through `onWriteError`.
 */
class VescFaultOccurrenceTracker(
  private val store: VescFaultStore,
  private val now: () -> Long = { System.currentTimeMillis() },
  private val newId: () -> String = { UUID.randomUUID().toString() },
  private val onReadError: ((operation: String, error: Throwable) -> Unit)? = null,
) {
  @Volatile
  var collectionEnabled: Boolean = true

  @Volatile
  var onChange: ((boardId: String, faults: List<VescFaultOccurrence>) -> Unit)? = null

  /**
   * @parity /modules/vescape-core/core/swift/faults/VescFaultOccurrenceTracker.swift `onOccurrenceOpened`
   */
  @Volatile
  var onOccurrenceOpened: (suspend (VescFaultOccurrence) -> Unit)? = null

  private val lock = Any()
  private val active = HashMap<String, VescFaultOccurrence>()
  private val hydrated = HashSet<String>()

  suspend fun onActiveFault(boardId: String, code: Int) {
    if (!collectionEnabled) return
    if (!hydrate(boardId)) return
    val timestamp = now()
    val current = synchronized(lock) { active[boardId] }
    if (current != null && current.code == code) {
      if (timestamp - current.lastObservedAtMs < OBSERVATION_WRITE_INTERVAL_MS) return
      val updated = current.copy(lastObservedAtMs = timestamp)
      store.upsert(updated)
      cache(updated)
      return
    }
    if (current != null) {
      store.upsert(current.copy(clearedAtMs = timestamp, lastObservedAtMs = timestamp))
    }
    val opened = VescFaultOccurrence(
      id = newId(),
      boardId = boardId,
      code = code,
      occurredAtMs = timestamp,
      lastObservedAtMs = timestamp,
      clearedAtMs = null,
      dismissed = false,
    )
    store.upsert(opened)
    cache(opened)
    onOccurrenceOpened?.invoke(opened)
    emit(boardId)
  }

  suspend fun onFaultCleared(boardId: String) {
    if (!collectionEnabled) return
    if (!hydrate(boardId)) return
    val current = synchronized(lock) { active[boardId] } ?: return
    val timestamp = now()
    store.upsert(current.copy(clearedAtMs = timestamp, lastObservedAtMs = maxOf(current.lastObservedAtMs, timestamp)))
    synchronized(lock) { active.remove(boardId) }
    emit(boardId)
  }

  suspend fun setDismissed(id: String, dismissed: Boolean) {
    if (!store.setDismissed(id, dismissed)) return
    synchronized(lock) {
      for ((boardId, occurrence) in active) {
        if (occurrence.id == id) active[boardId] = occurrence.copy(dismissed = dismissed)
      }
    }
    try {
      val boardId = store.getAll().firstOrNull { it.id == id }?.boardId ?: return
      emit(boardId)
    } catch (cancellation: CancellationException) {
      throw cancellation
    } catch (failure: Throwable) {
      onReadError?.invoke("vesc_fault_reload_after_dismiss", failure)
    }
  }

  /** @parity /modules/vescape-core/core/swift/faults/VescFaultOccurrenceTracker.swift `refresh` */
  suspend fun refresh(boardId: String) {
    synchronized(lock) {
      active.remove(boardId)
      hydrated.remove(boardId)
    }
    emit(boardId)
  }

  private fun cache(occurrence: VescFaultOccurrence) = synchronized(lock) {
    if (occurrence.boardId in hydrated) active[occurrence.boardId] = occurrence
  }

  suspend fun allFaults(): List<VescFaultOccurrence> = store.getAll()

  suspend fun emitSnapshot() {
    for ((boardId, faults) in store.getAll().groupBy { it.boardId }) {
      onChange?.invoke(boardId, faults)
    }
  }

  private suspend fun hydrate(boardId: String): Boolean {
    synchronized(lock) { if (hydrated.contains(boardId)) return true }
    val open = try {
      store.openLive(boardId)
    } catch (cancellation: CancellationException) {
      throw cancellation
    } catch (failure: Throwable) {
      onReadError?.invoke("vesc_fault_open_read", failure)
      return false
    }
    synchronized(lock) {
      hydrated.add(boardId)
      if (open != null) active.putIfAbsent(boardId, open)
    }
    return true
  }

  private suspend fun emit(boardId: String) {
    onChange?.invoke(boardId, store.getForBoard(boardId))
  }

  companion object {
    const val OBSERVATION_WRITE_INTERVAL_MS = 1_000L
  }
}
