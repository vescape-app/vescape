package app.vescape.core.connection

import androidx.annotation.MainThread
import app.vescape.core.runtime.Cancellable
import app.vescape.core.runtime.Scheduler

/** @parity /modules/vescape-core/core/swift/connection/BoardReach.swift `REACH_EXPIRY_MS` */
const val REACH_EXPIRY_MS = 30_000L

/** @parity /modules/vescape-core/core/swift/connection/BoardReach.swift `SWITCH_CHOICE_MS` */
const val SWITCH_CHOICE_MS = 1_000L

/** @parity /modules/vescape-core/core/swift/connection/BoardReach.swift `LinkedBoard` */
data class LinkedBoard(val boardId: String, val bleId: String, val announcesOnce: Boolean = false)

/**
 * @parity /modules/vescape-core/core/swift/connection/BoardReach.swift `BoardsInReach`
 * @parity /modules/vescape-core/src/index.ts `BoardsInReach`
 */
data class BoardsInReach(val boardIds: List<String> = emptyList(), val switchBoardId: String? = null)

/** @parity /modules/vescape-core/core/swift/connection/BoardReach.swift `BoardReach` */
@MainThread
class BoardReach(
  private val scheduler: Scheduler,
  private val nowMs: () -> Long,
  private val onChanged: (BoardsInReach) -> Unit,
) {
  private class Sighting(val firstSeenAtMs: Long, val expires: Boolean) {
    var lastSeenAtMs = firstSeenAtMs
    var rssi = 0
    val expiresAtMs: Long? get() = if (expires) lastSeenAtMs + REACH_EXPIRY_MS else null
  }

  var current = BoardsInReach()
    private set

  private var boards = emptyList<LinkedBoard>()
  private var selectedBoardId: String? = null
  private val sightings = HashMap<String, Sighting>()
  private var timer: Cancellable? = null

  fun setBoards(linked: List<LinkedBoard>, selectedBoardId: String?) {
    boards = linked
    this.selectedBoardId = selectedBoardId
    sightings.keys.retainAll(linked.mapTo(HashSet()) { key(it.bleId) })
    refresh()
  }

  fun seen(bleId: String, rssi: Int) {
    val key = key(bleId)
    val known = sightings[key]
    if (known != null) {
      known.lastSeenAtMs = nowMs()
      known.rssi = rssi
      return
    }
    val board = boards.firstOrNull { key(it.bleId) == key } ?: return
    sightings[key] = Sighting(nowMs(), expires = !board.announcesOnce).also { it.rssi = rssi }
    refresh()
  }

  fun withdrawn(bleId: String) {
    if (sightings.remove(key(bleId)) != null) refresh()
  }

  fun radioLost() {
    if (sightings.values.removeAll { it.expires }) refresh()
  }

  private fun refresh() {
    timer?.cancel()
    timer = null
    val now = nowMs()
    sightings.values.removeAll { sighting -> sighting.expiresAtMs?.let { it <= now } == true }
    val inReach = boards.filter { key(it.bleId) in sightings }
    val others = if (inReach.any { it.boardId == selectedBoardId }) emptyList() else inReach
    val choiceAtMs = others.minOfOrNull { sighting(it).firstSeenAtMs + SWITCH_CHOICE_MS }
    val kept = current.switchBoardId?.takeIf { id -> others.any { it.boardId == id } }
    val switchBoardId = when {
      kept != null -> kept
      choiceAtMs == null || choiceAtMs > now -> null
      else -> others.maxBy { sighting(it).rssi }.boardId
    }
    val nextAtMs = (sightings.values.map { it.expiresAtMs } + choiceAtMs?.takeIf { switchBoardId == null })
      .filterNotNull().minOrNull()
    if (nextAtMs != null) timer = scheduler.postDelayed(nextAtMs - now, ::refresh)
    val next = BoardsInReach(inReach.map { it.boardId }, switchBoardId)
    if (next == current) return
    current = next
    onChanged(next)
  }

  private fun sighting(board: LinkedBoard): Sighting = sightings.getValue(key(board.bleId))

  private fun key(bleId: String): String = bleId.lowercase()
}
