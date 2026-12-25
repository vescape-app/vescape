package app.vescape.core.standalone

import androidx.annotation.MainThread
import app.vescape.core.runtime.Cancellable
import app.vescape.core.runtime.Scheduler

/** @parity /modules/vescape-core/core/swift/standalone/WatchTakeover.swift `YIELD_RESEND_MS` */
const val YIELD_RESEND_MS = 4_000L

/** @parity /modules/vescape-core/core/swift/standalone/WatchTakeover.swift `YIELD_TIMEOUT_MS` */
const val YIELD_TIMEOUT_MS = 12_000L

/** @parity /modules/vescape-core/core/swift/standalone/WatchTakeover.swift `TAKEOVER_SCAN_MS` */
const val TAKEOVER_SCAN_MS = 10_000L

/** @parity /modules/vescape-core/core/swift/standalone/WatchTakeover.swift `TakeoverFailureReason` */
object TakeoverFailureReason {
  const val CANCELLED = "cancelled"
  const val TIMED_OUT = "timed_out"
  const val NOT_CONNECTED = "not_connected"
}

/**
 * @parity /modules/vescape-core/core/swift/standalone/WatchTakeover.swift `WatchSession`
 * @parity /modules/vescape-core/src/index.ts `WatchSession`
 */
data class WatchSession(
  val boardId: String,
  val state: WatchSessionState,
  val recording: Boolean,
  val takingOver: Boolean,
)

/** @parity /modules/vescape-core/core/swift/standalone/WatchTakeover.swift `WatchTakeoverStart` */
enum class WatchTakeoverStart { STARTED, RUNNING, NOT_HELD, BUSY }

/** @parity /modules/vescape-core/core/swift/standalone/WatchTakeover.swift `WatchTakeoverHost` */
@MainThread
interface WatchTakeoverHost {
  fun isLinked(boardId: String): Boolean
  fun requestStatus(sourceId: String)
  fun sendYield(sourceId: String, request: YieldRequest)
  fun sendComplete(sourceId: String, message: TakeoverComplete)
  fun adopt(boardId: String, reply: YieldedReply, onAdopted: () -> Unit)
  fun startScan(boardId: String): Boolean
  fun connect(boardId: String, recordingIntent: StandaloneRecordingIntent)
  fun unanswered(boardId: String)
  fun holdChanged(boardId: String, held: Boolean)
  fun holdsStored(holds: List<WatchHold>)
  fun sessionChanged(session: WatchSession?)
}

/** @parity /modules/vescape-core/core/swift/standalone/WatchTakeover.swift `WatchTakeover` */
@MainThread
class WatchTakeover(
  private val scheduler: Scheduler,
  nowMs: () -> Long,
  private val newRequestId: () -> String,
  private val host: WatchTakeoverHost,
) {
  private enum class Stage { REQUESTING, ADOPTING, SCANNING, CONNECTING }

  private class Run(val requestId: String, val hold: WatchHold) {
    var stage = Stage.REQUESTING
    var attempts = 0
    var watchEnded = false
    var recordingIntent = StandaloneRecordingIntent.DEFAULT
    var timer: Cancellable? = null
    val boardId: String get() = hold.status.boardId
    val holdsBoard: Boolean get() = stage != Stage.CONNECTING
  }

  private val holds = WatchHolds(scheduler, nowMs, ::onHoldChanged)
  private val announcedHeld = HashSet<String>()
  private var run: Run? = null
  private var unansweredRun: Run? = null

  var session: WatchSession? = null
    private set

  var selectedBoardId: String? = null
    set(value) {
      field = value
      publish()
    }

  val scanningBoardId: String? get() = run?.takeIf { it.stage == Stage.SCANNING }?.boardId

  val connectingBoardId: String? get() = run?.takeIf { it.stage == Stage.CONNECTING }?.boardId

  fun isHeld(boardId: String): Boolean =
    run?.let { it.holdsBoard && it.boardId == boardId } == true || holds.holdOf(boardId) != null

  fun received(sourceId: String, status: WatchSessionStatus) {
    if (status.state != WatchSessionState.ENDED && host.isLinked(status.boardId)) {
      if (status.state == WatchSessionState.CONNECTING || status.state == WatchSessionState.RECONNECTING) {
        host.sendComplete(sourceId, TakeoverComplete(newRequestId(), status))
      }
      return
    }
    noteEnd(sourceId, status)
    holds.received(sourceId, status)
  }

  fun replayed(sourceId: String, status: WatchSessionStatus) {
    noteEnd(sourceId, status)
    if (holds.replayed(sourceId, status)) host.requestStatus(sourceId)
  }

  fun restore(stored: List<WatchHold>) = holds.restore(stored)

  fun refresh() = holds.refresh()

  fun takeOver(boardId: String): WatchTakeoverStart {
    val hold = holds.holdOf(boardId)
    run?.let {
      if (it.boardId == boardId && (it.holdsBoard || hold == null)) return WatchTakeoverStart.RUNNING
      if (it.holdsBoard) return WatchTakeoverStart.BUSY
    }
    if (hold == null) return WatchTakeoverStart.NOT_HELD
    val next = Run(newRequestId(), hold)
    run?.timer?.cancel()
    run = next
    unansweredRun = null
    publish()
    request(next)
    return WatchTakeoverStart.STARTED
  }

  fun yieldNotSent(requestId: String) {
    val current = requesting(requestId) ?: return
    if (current.attempts == 1) unanswered(current)
  }

  fun replied(sourceId: String, reply: YieldedReply, phoneNowMs: Long) {
    unansweredRun?.takeIf { it.requestId == reply.requestId && it.hold.sourceId == sourceId }?.let {
      unansweredRun = null
      complete(it, TakeoverFailureReason.TIMED_OUT)
      return
    }
    val current = requesting(reply.requestId)?.takeIf { it.hold.sourceId == sourceId } ?: return
    current.timer?.cancel()
    current.stage = Stage.ADOPTING
    current.recordingIntent = reply.recordingIntent
    holds.retire(sourceId, current.hold.status.sessionId)
    host.adopt(current.boardId, reply.onPhoneClock(phoneNowMs)) {
      if (run === current && current.stage == Stage.ADOPTING) scan(current)
    }
  }

  fun boardNearby(boardId: String) {
    run?.takeIf { it.stage == Stage.SCANNING && it.boardId == boardId }?.let(::connect)
  }

  fun phoneConnected(boardId: String) {
    run?.takeIf { it.boardId == boardId }?.let {
      finish(it)
      complete(it)
    }
    holds.release(boardId).forEach { host.sendComplete(it.sourceId, TakeoverComplete(newRequestId(), it.status)) }
  }

  fun phoneSessionEnded(boardId: String) {
    val current = run?.takeIf { it.stage == Stage.CONNECTING && it.boardId == boardId } ?: return
    finish(current)
    complete(current, TakeoverFailureReason.NOT_CONNECTED)
  }

  fun cancel(): String? {
    val current = run?.takeIf { it.holdsBoard } ?: return null
    finish(current)
    complete(current, TakeoverFailureReason.CANCELLED)
    return current.boardId
  }

  private fun requesting(requestId: String): Run? =
    run?.takeIf { it.requestId == requestId && it.stage == Stage.REQUESTING }

  private fun request(current: Run) {
    current.attempts += 1
    val sentForMs = (current.attempts - 1) * YIELD_RESEND_MS
    val delayMs = minOf(YIELD_RESEND_MS, YIELD_TIMEOUT_MS - sentForMs)
    current.timer = scheduler.postDelayed(delayMs) {
      if (sentForMs + delayMs >= YIELD_TIMEOUT_MS) unanswered(current) else request(current)
    }
    val status = current.hold.status
    host.sendYield(
      current.hold.sourceId,
      YieldRequest(requestId = current.requestId, sessionId = status.sessionId, boardId = status.boardId),
    )
  }

  private fun unanswered(current: Run) {
    current.timer?.cancel()
    if (current.watchEnded) return scan(current)
    unansweredRun = current
    finish(current)
    host.unanswered(current.boardId)
  }

  private fun scan(current: Run) {
    current.stage = Stage.SCANNING
    current.timer = scheduler.postDelayed(TAKEOVER_SCAN_MS) { connect(current) }
    if (!host.startScan(current.boardId)) connect(current)
  }

  private fun connect(current: Run) {
    current.timer?.cancel()
    current.stage = Stage.CONNECTING
    host.connect(current.boardId, current.recordingIntent)
    onHoldChanged(current.boardId)
  }

  private fun finish(current: Run) {
    current.timer?.cancel()
    if (run !== current) return
    run = null
    onHoldChanged(current.boardId)
  }

  private fun complete(ended: Run, failure: String? = null) {
    host.sendComplete(ended.hold.sourceId, TakeoverComplete(ended.requestId, ended.hold.status, failure))
  }

  private fun noteEnd(sourceId: String, status: WatchSessionStatus) {
    val current = run ?: return
    if (status.state != WatchSessionState.ENDED || current.hold.sourceId != sourceId) return
    if (current.hold.status.sessionId == status.sessionId) current.watchEnded = true
  }

  private fun onHoldChanged(boardId: String) {
    host.holdsStored(holds.current)
    publish()
    if (isHeld(boardId)) {
      announcedHeld += boardId
      host.holdChanged(boardId, true)
    } else if (announcedHeld.remove(boardId)) {
      host.holdChanged(boardId, false)
    }
  }

  private fun publish() {
    val next = run?.takeIf { it.holdsBoard }?.let { WatchSession(it.hold.status, takingOver = true) }
      ?: (selectedBoardId?.let(holds::holdOf) ?: holds.current.maxByOrNull { it.receivedAtMs })
        ?.let { WatchSession(it.status, takingOver = false) }
    if (next == session) return
    session = next
    host.sessionChanged(next)
  }
}

private fun WatchSession(status: WatchSessionStatus, takingOver: Boolean): WatchSession =
  WatchSession(status.boardId, status.state, status.recording, takingOver)

private fun TakeoverComplete(requestId: String, status: WatchSessionStatus, failure: String? = null): TakeoverComplete =
  TakeoverComplete(
    requestId = requestId,
    sessionId = status.sessionId,
    boardId = status.boardId,
    success = failure == null,
    reason = failure,
  )
