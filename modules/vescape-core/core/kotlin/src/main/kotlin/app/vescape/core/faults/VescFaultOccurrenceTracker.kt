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
  private val opening = HashMap<String, String>()
  private var refreshGeneration = 0L

  suspend fun onActiveFault(boardId: String, code: Int) {
    if (!collectionEnabled) return
    if (!hydrate(boardId)) return
    val timestamp = now()
    val current = synchronized(lock) { active[boardId] }
    if (current != null && current.code == code) {
      if (timestamp - current.lastObservedAtMs < OBSERVATION_WRITE_INTERVAL_MS) return
      val updated = current.copy(lastObservedAtMs = timestamp)
      store.upsert(updated)
      synchronized(lock) { if (active[boardId]?.id == updated.id) active[boardId] = updated }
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
    synchronized(lock) { opening[boardId] = opened.id }
    try {
      store.upsert(opened)
      synchronized(lock) { if (boardId in hydrated) active[boardId] = opened }
    } finally {
      synchronized(lock) { opening.remove(boardId) }
    }
    onOccurrenceOpened?.invoke(opened)
    emit(boardId)
  }

  suspend fun onFaultCleared(boardId: String) {
    if (!collectionEnabled) return
    if (!hydrate(boardId)) return
    val current = synchronized(lock) { active[boardId] } ?: return
    val timestamp = now()
    store.upsert(current.copy(clearedAtMs = timestamp, lastObservedAtMs = maxOf(current.lastObservedAtMs, timestamp)))
    synchronized(lock) { if (active[boardId]?.id == current.id) active.remove(boardId) }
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
    val current = synchronized(lock) {
      refreshGeneration += 1
      active[boardId].also { if (it == null) hydrated.remove(boardId) }
    }
    val faults = store.getForBoard(boardId)
    synchronized(lock) {
      if (current != null && active[boardId]?.id == current.id && faults.none { it.id == current.id && it.clearedAtMs == null }) {
        active.remove(boardId)
        hydrated.remove(boardId)
      }
    }
    onChange?.invoke(boardId, faults)
  }

  /** @parity /modules/vescape-core/core/swift/faults/VescFaultOccurrenceTracker.swift `adopt` */
  suspend fun adopt(occurrence: VescFaultOccurrence) {
    if (!collectionEnabled) return
    val boardId = occurrence.boardId
    if (!hydrate(boardId)) return
    val current = synchronized(lock) { active[boardId] }
    if (current != null && current.id != occurrence.id) {
      store.upsert(current.copy(clearedAtMs = current.lastObservedAtMs))
    }
    store.upsert(occurrence)
    synchronized(lock) {
      refreshGeneration += 1
      active.remove(boardId)
      hydrated.remove(boardId)
    }
    hydrate(boardId)
    emit(boardId)
  }

  /** @parity /modules/vescape-core/core/swift/faults/VescFaultOccurrenceTracker.swift `openFaultId` */
  fun openFaultId(boardId: String): String? =
    if (!collectionEnabled) null else synchronized(lock) { opening[boardId] ?: active[boardId]?.id }

  suspend fun allFaults(): List<VescFaultOccurrence> = store.getAll()

  suspend fun emitSnapshot() {
    for ((boardId, faults) in store.getAll().groupBy { it.boardId }) {
      onChange?.invoke(boardId, faults)
    }
  }

  private suspend fun hydrate(boardId: String): Boolean {
    while (true) {
      val generation = synchronized(lock) {
        if (hydrated.contains(boardId)) return true
        refreshGeneration
      }
      val open = try {
        store.openLive(boardId)
      } catch (cancellation: CancellationException) {
        throw cancellation
      } catch (failure: Throwable) {
        onReadError?.invoke("vesc_fault_open_read", failure)
        return false
      }
      synchronized(lock) {
        if (generation == refreshGeneration) {
          hydrated.add(boardId)
          if (open != null) active.putIfAbsent(boardId, open)
          return true
        }
      }
    }
  }

  private suspend fun emit(boardId: String) {
    onChange?.invoke(boardId, store.getForBoard(boardId))
  }

  companion object {
    const val OBSERVATION_WRITE_INTERVAL_MS = 1_000L
  }
}
