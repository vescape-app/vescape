package app.vescape.core.standalone

import androidx.annotation.MainThread
import app.vescape.core.runtime.Cancellable
import app.vescape.core.runtime.Scheduler

/** @parity /modules/vescape-core/core/swift/standalone/WatchHolds.swift `WATCH_HOLD_TTL_MS` */
const val WATCH_HOLD_TTL_MS = 90_000L

private const val RETIRED_SESSION_LIMIT = 16

/** @parity /modules/vescape-core/core/swift/standalone/WatchHolds.swift `WatchHold` */
data class WatchHold(val sourceId: String, val status: WatchSessionStatus, val receivedAtMs: Long)

/** @parity /modules/vescape-core/core/swift/standalone/WatchHolds.swift `WatchHolds` */
@MainThread
class WatchHolds(
  private val scheduler: Scheduler,
  private val nowMs: () -> Long,
  private val onChanged: (boardId: String) -> Unit,
) {
  private val bySource = LinkedHashMap<String, WatchHold>()
  private val retired = ArrayDeque<String>()
  private var timer: Cancellable? = null

  val current: List<WatchHold> get() = bySource.values.filterNot(::isExpired)

  fun holdOf(boardId: String): WatchHold? = current.filter { it.status.boardId == boardId }.maxByOrNull { it.receivedAtMs }

  fun received(sourceId: String, status: WatchSessionStatus): Boolean {
    if (status.state == WatchSessionState.ENDED) {
      retire(sourceId, status.sessionId)
      return true
    }
    if (status.sessionId in retired) return false
    val previous = bySource[sourceId]
    if (previous != null && previous.status.sessionId == status.sessionId) {
      if (status.updatedAtMs <= previous.status.updatedAtMs) return false
    } else if (previous != null) {
      remember(previous.status.sessionId)
    }
    bySource[sourceId] = WatchHold(sourceId, status, nowMs())
    changed(setOfNotNull(previous?.status?.boardId, status.boardId))
    return true
  }

  fun replayed(sourceId: String, status: WatchSessionStatus): Boolean {
    if (status.state != WatchSessionState.ENDED) {
      return status.sessionId !in retired && current.none { it.sourceId == sourceId && it.status.sessionId == status.sessionId }
    }
    retire(sourceId, status.sessionId)
    return false
  }

  fun restore(holds: List<WatchHold>) {
    val restored = holds.filter { it.receivedAtMs <= nowMs() && !isExpired(it) && it.sourceId !in bySource }
    restored.forEach { bySource[it.sourceId] = it }
    changed(restored.mapTo(LinkedHashSet()) { it.status.boardId })
  }

  fun retire(sourceId: String, sessionId: String) {
    remember(sessionId)
    val held = bySource[sourceId]?.takeIf { it.status.sessionId == sessionId } ?: return
    bySource.remove(sourceId)
    changed(setOf(held.status.boardId))
  }

  fun release(boardId: String): List<WatchHold> {
    val released = current.filter { it.status.boardId == boardId }
    released.forEach { bySource.remove(it.sourceId) }
    if (released.isNotEmpty()) changed(setOf(boardId))
    return released
  }

  fun refresh() {
    val expired = bySource.values.filter(::isExpired)
    expired.forEach { bySource.remove(it.sourceId) }
    changed(expired.mapTo(LinkedHashSet()) { it.status.boardId })
  }

  private fun changed(boardIds: Set<String>) {
    timer?.cancel()
    timer = bySource.values.minOfOrNull { it.receivedAtMs + WATCH_HOLD_TTL_MS }
      ?.let { scheduler.postDelayed((it - nowMs()).coerceAtLeast(0L), ::refresh) }
    boardIds.forEach(onChanged)
  }

  private fun isExpired(hold: WatchHold): Boolean = nowMs() - hold.receivedAtMs >= WATCH_HOLD_TTL_MS

  private fun remember(sessionId: String) {
    if (sessionId in retired) return
    retired.addLast(sessionId)
    if (retired.size > RETIRED_SESSION_LIMIT) retired.removeFirst()
  }
}
