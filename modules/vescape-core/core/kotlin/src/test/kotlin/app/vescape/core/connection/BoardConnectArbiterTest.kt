package app.vescape.core.connection

import java.io.File
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** @parity /modules/vescape-core/core/swift/connection/BoardConnectArbiterTests.swift */
class BoardConnectArbiterTest {
  @Test
  fun `follows the shared contract`() {
    val scenarios = JSONObject(File("../../shared/board-connect-arbiter-contract.json").readText())
      .getJSONArray("scenarios")
    for (index in 0 until scenarios.length()) {
      val scenario = scenarios.getJSONObject(index)
      val steps = scenario.getJSONArray("steps")
      var state: BoardConnectState = BoardConnectState.Idle
      for (stepIndex in 0 until steps.length()) {
        val step = steps.getJSONObject(stepIndex)
        val label = "${scenario.getString("name")}, step $stepIndex"
        val result = BoardConnectArbiter.reduce(state, event(step.getJSONObject("event")))
        state = result.state
        assertEquals(label, step.getString("state"), describe(state))
        val effects = step.getJSONArray("effects")
        assertEquals(label, List(effects.length(), effects::getString), result.effects.map(::describe))
      }
    }
  }

  @Test
  fun `an event raised by an effect runs after the current effects`() {
    val log = mutableListOf<String>()
    lateinit var arbiter: BoardConnectArbiter
    arbiter = BoardConnectArbiter { effect ->
      log += describe(effect)
      when (effect) {
        is BoardConnectEffect.Load -> arbiter.dispatch(BoardConnectEvent.Loaded(effect.token, "A"))
        is BoardConnectEffect.ClearManualDisconnect -> arbiter.dispatch(BoardConnectEvent.Stop(byRider = false))
        else -> Unit
      }
    }

    arbiter.dispatch(BoardConnectEvent.Start(arbiter.nextToken(), BoardConnectOrigin.Rider, "A"))

    assertEquals(listOf("load 1 rider", "clear", "begin 1 rider A", "end 1"), log)
    assertEquals(BoardConnectState.Idle, arbiter.state)
  }

  private fun event(json: JSONObject): BoardConnectEvent {
    fun token() = json.getLong("token")
    fun board(): String? = if (json.isNull("board")) null else json.getString("board")
    fun origin() = BoardConnectOrigin.entries.first { it.wire == json.getString("origin") }
    fun facts(): BoardConnectFacts {
      val facts = json.optJSONObject("facts") ?: JSONObject()
      return BoardConnectFacts(
        enabled = facts.optBoolean("enabled", true),
        manualDisconnect = facts.optBoolean("manualDisconnect", false),
        restartWindow = facts.optBoolean("restartWindow", false),
        canScan = facts.optBoolean("canScan", true),
        heldByWatch = facts.optBoolean("heldByWatch", false),
      )
    }
    return when (val type = json.getString("type")) {
      "start" -> BoardConnectEvent.Start(token(), origin(), board(), facts())
      "boardKnown" -> BoardConnectEvent.BoardKnown(token(), json.getString("board"))
      "loaded" -> BoardConnectEvent.Loaded(token(), json.getString("board"), facts())
      "loadFailed" -> BoardConnectEvent.LoadFailed(token(), BoardConnectError(json.getString("code"), "Load failed"))
      "boardNearby" -> BoardConnectEvent.BoardNearby(token())
      "sessionConnected" -> BoardConnectEvent.SessionConnected(token())
      "sessionLinkLost" -> BoardConnectEvent.SessionLinkLost(token(), json.getBoolean("held"))
      "sessionEnded" -> BoardConnectEvent.SessionEnded(token())
      "watchHold" -> BoardConnectEvent.WatchHoldChanged(json.getString("board"), json.getBoolean("held"))
      "watchTakeover" -> BoardConnectEvent.WatchTakeoverStarted
      "stop" -> BoardConnectEvent.Stop(json.getBoolean("byRider"))
      "linking" -> BoardConnectEvent.LinkingChanged(json.getBoolean("active"))
      "linkSession" -> BoardConnectEvent.StartLinkSession(token())
      "selected" -> BoardConnectEvent.BoardSelected(board())
      "boardChanged" -> BoardConnectEvent.BoardChanged(json.getString("board"))
      "disallowed" -> BoardConnectEvent.Disallowed(origin())
      else -> error("Unknown event $type")
    }
  }

  private fun describe(state: BoardConnectState): String = when (state) {
    BoardConnectState.Idle -> "idle"
    BoardConnectState.Linking -> "linking"
    is BoardConnectState.Waiting -> "waiting ${state.token} ${state.boardId}"
    is BoardConnectState.Session ->
      "session ${state.token} ${state.origin.wire} ${state.boardId}" + (if (state.connected) " connected" else "") +
        (if (state.linkLost) " lost" else "")
    is BoardConnectState.Resolving ->
      "resolving ${state.token} ${state.origin.wire} ${state.boardId ?: "?"}" +
        (state.replacing?.let { " over ${it.token}" } ?: "") +
        (state.nearbyBoardId?.let { " nearby $it" } ?: "")
  }

  private fun describe(effect: BoardConnectEffect): String = when (effect) {
    is BoardConnectEffect.Load -> "load ${effect.token} ${effect.origin.wire}"
    is BoardConnectEffect.Begin ->
      "begin ${effect.token} ${effect.origin.wire} ${effect.boardId}" + (effect.replacing?.let { " over $it" } ?: "")
    is BoardConnectEffect.End -> "end ${effect.token}"
    is BoardConnectEffect.BeginLinkSession -> "beginLink ${effect.token}"
    BoardConnectEffect.EndLinkSession -> "endLink"
    is BoardConnectEffect.StoreManualDisconnect -> "store ${effect.boardId}"
    BoardConnectEffect.ClearManualDisconnect -> "clear"
    is BoardConnectEffect.Reject -> "reject ${effect.token} ${effect.error.code}"
    BoardConnectEffect.TryLaunch -> "tryLaunch"
    BoardConnectEffect.NothingToDo -> "nothingToDo"
  }
}
