package app.vescape.core.connection

import androidx.annotation.MainThread

/** @parity /modules/vescape-core/core/swift/connection/BoardConnectArbiter.swift `BoardConnectOrigin` */
enum class BoardConnectOrigin(val wire: String) {
  Launch("launch"),
  AutoStart("autoStart"),
  Rider("rider"),
  Notification("notification"),
  LinkFinished("linkFinished"),
  Restore("restore"),
  Replay("replay");

  val isAutomatic: Boolean get() = this == Launch || this == AutoStart

  internal val replacesAnything: Boolean get() = this == Rider || this == LinkFinished || this == Replay

  internal val clearsManualDisconnect: Boolean
    get() = this == Rider || this == Notification || this == LinkFinished
}

/** @parity /modules/vescape-core/core/swift/connection/BoardConnectArbiter.swift `BoardConnectFacts` */
data class BoardConnectFacts(
  val enabled: Boolean = true,
  val manualDisconnect: Boolean = false,
  val restartWindow: Boolean = false,
  val canScan: Boolean = true,
  val heldByWatch: Boolean = false,
) {
  internal fun allows(origin: BoardConnectOrigin): Boolean = when {
    origin.isAutomatic -> enabled && !manualDisconnect && !restartWindow && !heldByWatch
    origin == BoardConnectOrigin.Restore -> !heldByWatch
    else -> true
  }
}

/** @parity /modules/vescape-core/core/swift/connection/BoardConnectArbiter.swift `BoardConnectState` */
sealed interface BoardConnectState {
  val leavesRadioFree: Boolean
    get() = when (this) {
      Idle, is Waiting -> true
      is Resolving -> replacing == null && origin != BoardConnectOrigin.Restore
      is Session, Linking -> false
    }

  val session: Session?
    get() = when (this) {
      is Session -> this
      is Resolving -> replacing
      Idle, is Waiting, Linking -> null
    }

  val connectedBoardId: String?
    get() = session?.takeIf { it.connected && !it.linkLost && it.origin != BoardConnectOrigin.Replay }?.boardId

  fun connects(boardId: String): Boolean = when (this) {
    is Session -> this.boardId == boardId
    is Resolving -> this.boardId == boardId
    Idle, is Waiting, Linking -> false
  }

  data object Idle : BoardConnectState

  data class Waiting(val token: Long, val boardId: String) : BoardConnectState

  data class Resolving(
    val token: Long,
    val origin: BoardConnectOrigin,
    val boardId: String?,
    val replacing: Session? = null,
    val nearbyBoardId: String? = null,
  ) : BoardConnectState

  data class Session(
    val token: Long,
    val origin: BoardConnectOrigin,
    val boardId: String,
    val connected: Boolean = false,
    val linkLost: Boolean = false,
  ) : BoardConnectState

  data object Linking : BoardConnectState
}

/** @parity /modules/vescape-core/core/swift/connection/BoardConnectArbiter.swift `BoardConnectEvent` */
sealed interface BoardConnectEvent {
  data class Start(
    val token: Long,
    val origin: BoardConnectOrigin,
    val boardId: String? = null,
    val facts: BoardConnectFacts = BoardConnectFacts(),
  ) : BoardConnectEvent

  data class BoardKnown(val token: Long, val boardId: String) : BoardConnectEvent

  data class Loaded(
    val token: Long,
    val boardId: String,
    val facts: BoardConnectFacts = BoardConnectFacts(),
  ) : BoardConnectEvent

  data class LoadFailed(val token: Long, val error: BoardConnectError) : BoardConnectEvent

  data class BoardNearby(val token: Long) : BoardConnectEvent

  data class SessionConnected(val token: Long) : BoardConnectEvent

  data class SessionLinkLost(val token: Long, val heldByWatch: Boolean) : BoardConnectEvent

  data class SessionEnded(val token: Long) : BoardConnectEvent

  data class WatchHoldChanged(val boardId: String, val held: Boolean) : BoardConnectEvent

  data object WatchTakeoverStarted : BoardConnectEvent

  data class Stop(val byRider: Boolean) : BoardConnectEvent

  data class LinkingChanged(val active: Boolean) : BoardConnectEvent

  data class StartLinkSession(val token: Long) : BoardConnectEvent

  data class BoardSelected(val boardId: String?) : BoardConnectEvent

  data class BoardChanged(val boardId: String) : BoardConnectEvent

  data class Disallowed(val origin: BoardConnectOrigin) : BoardConnectEvent
}

/** @parity /modules/vescape-core/core/swift/connection/BoardConnectArbiter.swift `BoardConnectError` */
data class BoardConnectError(val code: String, val message: String) {
  companion object {
    val SessionEnded = BoardConnectError("ERROR", "Board session ended")
    val ProbeActive = BoardConnectError("PROBE_ACTIVE", "Board Probe is active")
    val NotAllowed = BoardConnectError("CONNECT_NOT_ALLOWED", "Board connect is not allowed now")
  }
}

/** @parity /modules/vescape-core/core/swift/connection/BoardConnectArbiter.swift `BoardConnectEffect` */
sealed interface BoardConnectEffect {
  data class Load(val token: Long, val origin: BoardConnectOrigin) : BoardConnectEffect

  data class Begin(
    val token: Long,
    val origin: BoardConnectOrigin,
    val boardId: String,
    val replacing: Long?,
  ) : BoardConnectEffect

  data class End(val token: Long) : BoardConnectEffect

  data class BeginLinkSession(val token: Long) : BoardConnectEffect

  data object EndLinkSession : BoardConnectEffect

  data class StoreManualDisconnect(val boardId: String) : BoardConnectEffect

  data object ClearManualDisconnect : BoardConnectEffect

  data class Reject(val token: Long, val error: BoardConnectError) : BoardConnectEffect

  data object TryLaunch : BoardConnectEffect

  data object NothingToDo : BoardConnectEffect
}

/** @parity /modules/vescape-core/core/swift/connection/BoardConnectArbiter.swift `BoardConnectStep` */
data class BoardConnectStep(val state: BoardConnectState, val effects: List<BoardConnectEffect> = emptyList())

/**
 * @parity /modules/vescape-core/core/swift/connection/BoardConnectArbiter.swift `BoardConnectArbiter`
 */
@MainThread
class BoardConnectArbiter(private val run: (BoardConnectEffect) -> Unit) {
  var state: BoardConnectState = BoardConnectState.Idle
    private set

  private val queue = ArrayDeque<BoardConnectEvent>()
  private var draining = false
  private var lastToken = 0L

  fun nextToken(): Long = ++lastToken

  fun dispatch(event: BoardConnectEvent) {
    queue.addLast(event)
    if (draining) return
    draining = true
    try {
      while (true) {
        val step = reduce(state, queue.removeFirstOrNull() ?: break)
        state = step.state
        step.effects.forEach(run)
      }
    } finally {
      draining = false
    }
  }

  companion object {
    fun reduce(state: BoardConnectState, event: BoardConnectEvent): BoardConnectStep = when (event) {
      is BoardConnectEvent.Start -> start(state, event)
      is BoardConnectEvent.BoardKnown -> BoardConnectStep(
        state.resolving(event.token)?.copy(boardId = event.boardId) ?: state,
      )
      is BoardConnectEvent.Loaded -> state.resolving(event.token)?.let { loaded(it, event) } ?: BoardConnectStep(state)
      is BoardConnectEvent.LoadFailed ->
        state.resolving(event.token)?.let { abandon(it, event.error) } ?: BoardConnectStep(state)
      is BoardConnectEvent.BoardNearby -> boardNearby(state, event.token)
      is BoardConnectEvent.SessionConnected ->
        BoardConnectStep(updateSession(state, event.token) { it.copy(connected = true, linkLost = false) })
      is BoardConnectEvent.SessionLinkLost -> sessionLinkLost(state, event)
      is BoardConnectEvent.SessionEnded -> BoardConnectStep(updateSession(state, event.token) { null })
      is BoardConnectEvent.WatchHoldChanged -> watchHoldChanged(state, event)
      BoardConnectEvent.WatchTakeoverStarted -> watchTakeoverStarted(state)
      is BoardConnectEvent.Stop -> stop(state, event.byRider)
      is BoardConnectEvent.LinkingChanged -> linkingChanged(state, event.active)
      is BoardConnectEvent.StartLinkSession -> BoardConnectStep(
        state,
        listOf(
          if (state == BoardConnectState.Linking) {
            BoardConnectEffect.BeginLinkSession(event.token)
          } else {
            BoardConnectEffect.Reject(event.token, BoardConnectError.SessionEnded)
          },
        ),
      )
      is BoardConnectEvent.BoardSelected -> boardSelected(state, event.boardId)
      is BoardConnectEvent.BoardChanged -> boardChanged(state, event.boardId)
      is BoardConnectEvent.Disallowed -> disallowed(state, event.origin)
    }

    private fun BoardConnectState.resolving(token: Long): BoardConnectState.Resolving? =
      (this as? BoardConnectState.Resolving)?.takeIf { it.token == token }

    private fun start(state: BoardConnectState, event: BoardConnectEvent.Start): BoardConnectStep {
      val origin = event.origin
      val allowed = event.facts.allows(origin)
      val accepted = allowed && when (state) {
        BoardConnectState.Idle -> true
        is BoardConnectState.Waiting -> origin != BoardConnectOrigin.Launch && origin != BoardConnectOrigin.Restore
        is BoardConnectState.Resolving ->
          origin.replacesAnything ||
            (origin == BoardConnectOrigin.Notification && state.origin.isAutomatic) ||
            (origin == BoardConnectOrigin.AutoStart && state.origin == BoardConnectOrigin.Launch)
        is BoardConnectState.Session ->
          origin.replacesAnything || (origin == BoardConnectOrigin.AutoStart && state.isWaitingLaunch)
        BoardConnectState.Linking -> false
      }
      if (!accepted) {
        val probing = state == BoardConnectState.Linking && origin.replacesAnything
        val error = if (probing) BoardConnectError.ProbeActive else BoardConnectError.NotAllowed
        return BoardConnectStep(
          state,
          listOfNotNull(
            BoardConnectEffect.Reject(event.token, error),
            BoardConnectEffect.NothingToDo.takeIf { state == BoardConnectState.Idle },
          ),
        )
      }
      val replaced = when (state) {
        is BoardConnectState.Waiting -> state.token
        is BoardConnectState.Resolving -> state.token
        else -> null
      }
      return BoardConnectStep(
        BoardConnectState.Resolving(
          token = event.token,
          origin = origin,
          boardId = event.boardId,
          replacing = (state as? BoardConnectState.Resolving)?.replacing ?: state as? BoardConnectState.Session,
        ),
        listOfNotNull(
          replaced?.let { BoardConnectEffect.Reject(it, BoardConnectError.SessionEnded) },
          BoardConnectEffect.Load(event.token, origin),
        ),
      )
    }

    private fun boardNearby(state: BoardConnectState, token: Long): BoardConnectStep {
      if (state !is BoardConnectState.Waiting || state.token != token) return BoardConnectStep(state)
      return BoardConnectStep(
        BoardConnectState.Resolving(
          token = token,
          origin = BoardConnectOrigin.Launch,
          boardId = state.boardId,
          nearbyBoardId = state.boardId,
        ),
        listOf(BoardConnectEffect.Load(token, BoardConnectOrigin.Launch)),
      )
    }

    private fun loaded(state: BoardConnectState.Resolving, event: BoardConnectEvent.Loaded): BoardConnectStep {
      if (!event.facts.allows(state.origin)) return abandon(state, BoardConnectError.NotAllowed)
      if (state.origin == BoardConnectOrigin.AutoStart && state.replacing?.yieldsTo(event.boardId) == false) {
        return abandon(state, BoardConnectError.NotAllowed)
      }
      if (state.origin == BoardConnectOrigin.Launch && event.facts.canScan && state.nearbyBoardId != event.boardId) {
        return BoardConnectStep(
          BoardConnectState.Waiting(state.token, event.boardId),
          listOf(BoardConnectEffect.NothingToDo),
        )
      }
      return BoardConnectStep(
        BoardConnectState.Session(state.token, state.origin, event.boardId),
        listOfNotNull(
          BoardConnectEffect.ClearManualDisconnect.takeIf { state.origin.clearsManualDisconnect },
          BoardConnectEffect.Begin(state.token, state.origin, event.boardId, state.replacing?.token),
        ),
      )
    }

    private fun abandon(state: BoardConnectState.Resolving, error: BoardConnectError): BoardConnectStep =
      BoardConnectStep(
        state.replacing ?: BoardConnectState.Idle,
        listOfNotNull(
          BoardConnectEffect.Reject(state.token, error),
          when {
            state.replacing != null -> null
            state.origin == BoardConnectOrigin.Launch -> BoardConnectEffect.NothingToDo
            else -> BoardConnectEffect.TryLaunch
          },
        ),
      )

    private val BoardConnectState.Session.isWaitingLaunch: Boolean
      get() = origin == BoardConnectOrigin.Launch && !connected

    private fun BoardConnectState.Session.yieldsTo(nearbyBoardId: String): Boolean =
      isWaitingLaunch && boardId != nearbyBoardId

    private fun updateSession(
      state: BoardConnectState,
      token: Long,
      update: (BoardConnectState.Session) -> BoardConnectState.Session?,
    ): BoardConnectState = when {
      state is BoardConnectState.Session && state.token == token -> update(state) ?: BoardConnectState.Idle
      state is BoardConnectState.Resolving && state.replacing?.token == token ->
        state.copy(replacing = update(state.replacing))
      else -> state
    }

    private fun sessionLinkLost(state: BoardConnectState, event: BoardConnectEvent.SessionLinkLost): BoardConnectStep {
      val lost = updateSession(state, event.token) { it.copy(linkLost = it.connected) }
      val session = lost.session?.takeIf { event.heldByWatch && it.token == event.token }
      return if (session == null) BoardConnectStep(lost) else yieldToWatch(lost, session.boardId)
    }

    private fun watchHoldChanged(state: BoardConnectState, event: BoardConnectEvent.WatchHoldChanged): BoardConnectStep =
      when {
        event.held -> yieldToWatch(state, event.boardId)
        state == BoardConnectState.Idle -> BoardConnectStep(state, listOf(BoardConnectEffect.TryLaunch))
        else -> BoardConnectStep(state)
      }

    private fun watchTakeoverStarted(state: BoardConnectState): BoardConnectStep =
      if (state == BoardConnectState.Idle || state == BoardConnectState.Linking || state.connectedBoardId != null) {
        BoardConnectStep(state)
      } else {
        BoardConnectStep(BoardConnectState.Idle, endAll(state))
      }

    private fun yieldToWatch(state: BoardConnectState, boardId: String): BoardConnectStep {
      if (state is BoardConnectState.Waiting && state.boardId == boardId) {
        return disallowed(state, BoardConnectOrigin.Launch)
      }
      val session = state.session?.takeIf { it.boardId == boardId && it.yieldsToWatch } ?: return BoardConnectStep(state)
      return BoardConnectStep(updateSession(state, session.token) { null }, listOf(BoardConnectEffect.End(session.token)))
    }

    private val BoardConnectState.Session.yieldsToWatch: Boolean
      get() = if (connected) linkLost else origin.isAutomatic || origin == BoardConnectOrigin.Restore

    private fun stop(state: BoardConnectState, byRider: Boolean): BoardConnectStep {
      if (state == BoardConnectState.Linking) {
        return BoardConnectStep(state, listOf(BoardConnectEffect.EndLinkSession))
      }
      val stopped = if (byRider) manualDisconnectBoardId(state) else null
      return BoardConnectStep(
        BoardConnectState.Idle,
        endAll(state) + listOfNotNull(stopped?.let(BoardConnectEffect::StoreManualDisconnect)),
      )
    }

    private fun manualDisconnectBoardId(state: BoardConnectState): String? = when (state) {
      is BoardConnectState.Session -> state.boardId.takeIf { state.origin != BoardConnectOrigin.Replay }
      is BoardConnectState.Waiting -> state.boardId
      is BoardConnectState.Resolving ->
        state.boardId?.takeIf { state.origin != BoardConnectOrigin.Replay }
          ?: state.replacing?.let(::manualDisconnectBoardId)
      BoardConnectState.Idle, BoardConnectState.Linking -> null
    }

    private fun linkingChanged(state: BoardConnectState, active: Boolean): BoardConnectStep = when {
      active -> BoardConnectStep(
        BoardConnectState.Linking,
        if (state == BoardConnectState.Linking || state == BoardConnectState.Idle) emptyList() else endAll(state),
      )
      state == BoardConnectState.Linking -> BoardConnectStep(BoardConnectState.Idle, listOf(BoardConnectEffect.TryLaunch))
      else -> BoardConnectStep(state)
    }

    private fun boardSelected(state: BoardConnectState, boardId: String?): BoardConnectStep {
      val next = when {
        state == BoardConnectState.Idle -> BoardConnectStep(state, listOf(BoardConnectEffect.TryLaunch))
        state is BoardConnectState.Waiting && state.boardId != boardId -> restartLaunch(state.token)
        state is BoardConnectState.Resolving && state.origin.isAutomatic &&
          (boardId == null || state.boardId != boardId) -> if (state.replacing == null) {
          restartLaunch(state.token)
        } else {
          BoardConnectStep(
            state.replacing,
            listOf(BoardConnectEffect.Reject(state.token, BoardConnectError.SessionEnded)),
          )
        }
        else -> BoardConnectStep(state)
      }
      return next.copy(effects = listOf(BoardConnectEffect.ClearManualDisconnect) + next.effects)
    }

    private fun boardChanged(state: BoardConnectState, boardId: String): BoardConnectStep = when {
      state is BoardConnectState.Waiting && state.boardId == boardId -> restartLaunch(state.token)
      state is BoardConnectState.Resolving && state.origin == BoardConnectOrigin.Launch &&
        (state.boardId == null || state.boardId == boardId) -> restartLaunch(state.token)
      else -> BoardConnectStep(state)
    }

    private fun restartLaunch(token: Long): BoardConnectStep = BoardConnectStep(
      BoardConnectState.Idle,
      listOf(BoardConnectEffect.Reject(token, BoardConnectError.SessionEnded), BoardConnectEffect.TryLaunch),
    )

    private fun disallowed(state: BoardConnectState, origin: BoardConnectOrigin): BoardConnectStep = when {
      state is BoardConnectState.Waiting && origin == BoardConnectOrigin.Launch -> BoardConnectStep(
        BoardConnectState.Idle,
        listOf(
          BoardConnectEffect.Reject(state.token, BoardConnectError.NotAllowed),
          BoardConnectEffect.NothingToDo,
        ),
      )
      state is BoardConnectState.Resolving && state.origin == origin -> abandon(state, BoardConnectError.NotAllowed)
      else -> BoardConnectStep(state)
    }

    private fun endAll(state: BoardConnectState): List<BoardConnectEffect> = when (state) {
      is BoardConnectState.Session -> listOf(BoardConnectEffect.End(state.token))
      is BoardConnectState.Waiting -> listOf(
        BoardConnectEffect.Reject(state.token, BoardConnectError.SessionEnded),
        BoardConnectEffect.NothingToDo,
      )
      is BoardConnectState.Resolving -> listOf(
        BoardConnectEffect.Reject(state.token, BoardConnectError.SessionEnded),
        state.replacing?.let { BoardConnectEffect.End(it.token) } ?: BoardConnectEffect.NothingToDo,
      )
      BoardConnectState.Idle, BoardConnectState.Linking -> listOf(BoardConnectEffect.NothingToDo)
    }
  }
}
