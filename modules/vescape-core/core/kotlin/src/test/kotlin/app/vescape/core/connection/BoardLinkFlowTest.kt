package app.vescape.core.connection

import app.vescape.core.protocol.BoardTransport
import app.vescape.core.runtime.TestScheduler
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test

class BoardLinkFlowTest {
  private class FakeHost : BoardLinkHost {
    val events = mutableListOf<String>()
    val progressSteps = mutableListOf<String>()
    val linking = mutableListOf<Boolean>()
    var armedBoardId: String? = null
    var sessionRequest: BoardLinkSessionRequest? = null
    var onStarted: (() -> Unit)? = null
    var onFailed: ((String, String) -> Unit)? = null
    var deferStop = false
    val pendingStops = mutableListOf<() -> Unit>()

    override fun stopBoardSession(onStopped: () -> Unit) {
      events += "stop"
      if (deferStop) pendingStops += onStopped else onStopped()
    }

    override fun startLinkSession(
      request: BoardLinkSessionRequest,
      onStarted: () -> Unit,
      onFailed: (String, String) -> Unit,
    ) {
      events += "start"
      sessionRequest = request
      this.onStarted = onStarted
      this.onFailed = onFailed
    }

    override fun onProbeProgress(progress: Map<String, Any?>) {
      progressSteps += progress["step"] as String
    }

    override fun onLinkingChanged(active: Boolean) {
      linking += active
    }

    override fun setPendingLinkConnect(boardId: String?) {
      armedBoardId = boardId
    }
  }

  private val scheduler = TestScheduler()
  private val host = FakeHost()
  private val cancelledProbes = mutableListOf<String>()
  private var complete: ((TransportDetection.Result) -> Unit)? = null
  private val flow = BoardLinkFlow(
    scheduler = scheduler,
    host = host,
    detection = { _, _, _, onComplete, _ ->
      complete = onComplete
      BoardProbeHandle { reason -> cancelledProbes += reason }
    },
    diagnostics = { _, _ -> },
    nowMs = { scheduler.currentTimeMs },
  )

  private val candidate = TransportDetection.Candidate(
    transport = BoardTransport.Can(84),
    hasBms = true,
    vescFirmwareVersion = "6.05",
    refloatVersion = "1.2.1",
    refloatBaseVersion = "1.2",
  )

  private var linked: Map<String, Any?>? = null
  private var error: Pair<String, String>? = null

  private fun probed(probeId: String = "probe-1"): Map<String, Any?> {
    var result: Map<String, Any?>? = null
    flow.probe(probeId, "AA:BB", { result = it }, { code, message -> error = code to message })
    complete!!(TransportDetection.Result(listOf(candidate), TransportDetection.Outcome.Resolved(candidate.transport)))
    return result!!
  }

  private fun finalize(probeId: String = "probe-1", transport: Any? = BoardTransport.toBridge(candidate.transport)) {
    flow.finalize(probeId, "board-1", "AA:BB", transport, { linked = it }, { code, message -> error = code to message })
  }

  @Test
  fun `probe reports the detection result and holds the linking gate only while running`() {
    val result = probed()

    assertEquals("resolved", result["outcome"])
    assertEquals(BoardTransport.toBridge(candidate.transport), result["transport"])
    assertEquals(listOf(true, false), host.linking)
    assertEquals(listOf("stop"), host.events)
  }

  @Test
  fun `finalize links once board and motor config are freshly persisted`() {
    probed()
    finalize()
    val attemptId = host.sessionRequest!!.attemptId
    host.onStarted!!()
    scheduler.advance(1_000)
    flow.onFreshConfigPersisted("board-1", BoardLinkConfigKind.Board, attemptId)
    scheduler.advance(500)
    flow.onFreshConfigPersisted("board-1", BoardLinkConfigKind.Motor, attemptId)

    assertEquals("1.2", host.sessionRequest!!.refloatBaseVersion)
    assertEquals(listOf("session", "config", "motor-config"), host.progressSteps)
    assertEquals(4, linked!!["linkVersion"])
    assertEquals("1.2", linked!!["refloatBaseVersion"])
    assertEquals("board-1", host.armedBoardId)
    assertEquals(listOf("stop", "start", "stop"), host.events)
    assertEquals(listOf(true, false, true, false), host.linking)
    assertFalse(flow.isLinking)
  }

  @Test
  fun `config saved before the session reports started still links`() {
    probed()
    finalize()
    val attemptId = host.sessionRequest!!.attemptId
    flow.onFreshConfigPersisted("board-1", BoardLinkConfigKind.Motor, attemptId)
    flow.onFreshConfigPersisted("board-1", BoardLinkConfigKind.Board, attemptId)
    assertNull(linked)

    host.onStarted!!()

    assertEquals(listOf("session", "config", "motor-config"), host.progressSteps)
    assertEquals("board-1", host.armedBoardId)
    assertEquals(4, linked!!["linkVersion"])
  }

  @Test
  fun `config for another board does not advance the link`() {
    probed()
    finalize()
    val attemptId = host.sessionRequest!!.attemptId
    host.onStarted!!()
    flow.onFreshConfigPersisted("board-2", BoardLinkConfigKind.Board, attemptId)
    scheduler.advance(BoardLinkFlow.CONFIG_TIMEOUT_MS)

    assertEquals("PROBE_CONFIG_TIMEOUT", error!!.first)
    assertNull(host.armedBoardId)
  }

  @Test
  fun `late config save from a cancelled link attempt does not advance a retry for the same board`() {
    probed("probe-1")
    finalize("probe-1")
    val firstAttemptId = host.sessionRequest!!.attemptId
    host.onStarted!!()
    flow.cancel("probe-1", "js_cancelled")
    error = null

    probed("probe-2")
    finalize("probe-2")
    val secondAttemptId = host.sessionRequest!!.attemptId
    assertNotEquals(firstAttemptId, secondAttemptId)
    host.onStarted!!()

    flow.onFreshConfigPersisted("board-1", BoardLinkConfigKind.Board, firstAttemptId)
    flow.onFreshConfigPersisted("board-1", BoardLinkConfigKind.Motor, firstAttemptId)
    assertNull(linked)
    assertNull(host.armedBoardId)
    assertEquals("config", host.progressSteps.last())

    flow.onFreshConfigPersisted("board-1", BoardLinkConfigKind.Board, secondAttemptId)
    flow.onFreshConfigPersisted("board-1", BoardLinkConfigKind.Motor, secondAttemptId)
    assertEquals(4, linked!!["linkVersion"])
    assertEquals("board-1", host.armedBoardId)
  }

  @Test
  fun `late config save during deferred stop of a replaced finalize does not advance the replacement`() {
    probed()
    finalize()
    val firstAttemptId = host.sessionRequest!!.attemptId
    host.deferStop = true
    finalize()
    flow.onFreshConfigPersisted("board-1", BoardLinkConfigKind.Board, firstAttemptId)
    flow.onFreshConfigPersisted("board-1", BoardLinkConfigKind.Motor, firstAttemptId)
    host.deferStop = false
    host.pendingStops.removeAt(0)()
    error = null

    host.onStarted!!()
    assertNull(linked)
    scheduler.advance(BoardLinkFlow.CONFIG_TIMEOUT_MS)
    assertEquals("PROBE_CONFIG_TIMEOUT", error!!.first)
    assertNull(host.armedBoardId)
  }

  @Test
  fun `motor config timeout counts from the board config save and stops the session`() {
    probed()
    finalize()
    val attemptId = host.sessionRequest!!.attemptId
    host.onStarted!!()
    scheduler.advance(25_000)
    flow.onFreshConfigPersisted("board-1", BoardLinkConfigKind.Board, attemptId)
    scheduler.advance(BoardLinkFlow.MOTOR_CONFIG_TIMEOUT_MS - 1)
    assertNull(error)

    scheduler.advance(1)

    assertEquals("PROBE_MOTOR_CONFIG_TIMEOUT", error!!.first)
    assertEquals(listOf("stop", "start", "stop"), host.events)
    assertFalse(flow.isLinking)
  }

  @Test
  fun `undecodable motor config links without motor values`() {
    probed()
    finalize()
    val attemptId = host.sessionRequest!!.attemptId
    host.onStarted!!()
    flow.onFreshConfigPersisted("board-1", BoardLinkConfigKind.Board, attemptId)
    flow.onLinkConfigUnavailable("board-1", BoardLinkConfigKind.Motor, attemptId, "MCCONF_UNKNOWN_SIGNATURE", "signature 1")

    assertNull(error)
    assertEquals(4, linked!!["linkVersion"])
    assertEquals("board-1", host.armedBoardId)
  }

  @Test
  fun `undecodable board config fails the link without waiting for the timeout`() {
    probed()
    finalize()
    val attemptId = host.sessionRequest!!.attemptId
    host.onStarted!!()
    flow.onLinkConfigUnavailable("board-1", BoardLinkConfigKind.Board, attemptId, "UNSUPPORTED_SCHEMA", "unknown type")

    assertEquals("PROBE_CONFIG_UNSUPPORTED", error!!.first)
    assertNull(linked)
    assertEquals(listOf("stop", "start", "stop"), host.events)
    assertFalse(flow.isLinking)
  }

  @Test
  fun `session start failure ends the finalize and frees the probe`() {
    probed()
    finalize()
    host.onFailed!!("NEEDS_LINK", "no link")

    assertEquals("NEEDS_LINK" to "no link", error)
    error = null
    finalize()
    assertEquals("PROBE_NOT_FOUND", error!!.first)
  }

  @Test
  fun `cancel during finalize stops the session and drops the pending connect`() {
    probed()
    finalize()
    host.onStarted!!()
    flow.cancel("probe-1", "js_cancelled")

    assertEquals("PROBE_CANCELLED", error!!.first)
    assertNull(host.armedBoardId)
    assertEquals(listOf("stop", "start", "stop"), host.events)
    assertEquals(0, scheduler.pendingCount)
  }

  @Test
  fun `replacing a finalize starts the new session only after the old one stopped`() {
    probed()
    finalize()
    host.deferStop = true
    finalize()

    assertEquals(listOf("stop", "start", "stop"), host.events)
    assertNull(error)
    host.pendingStops.removeAt(0)()
    assertEquals("PROBE_CANCELLED", error!!.first)
    assertEquals(listOf("stop", "start", "stop", "start"), host.events)
  }

  @Test
  fun `cancel during detection cancels the detector with the reason`() {
    flow.probe("probe-1", "AA:BB", {}, { code, message -> error = code to message })
    flow.cancel(null, "replaced")

    assertEquals(listOf("replaced"), cancelledProbes)
    assertEquals("PROBE_CANCELLED", error!!.first)
    assertEquals(listOf(true, false), host.linking)
  }

  @Test
  fun `finalize rejects invalid and unverified candidates without starting a session`() {
    probed()
    finalize(transport = "bogus")
    assertEquals("PROBE_CANDIDATE_INVALID", error!!.first)
    finalize(transport = BoardTransport.toBridge(BoardTransport.Direct))
    assertEquals("PROBE_CANDIDATE_UNVERIFIED", error!!.first)
    assertEquals(listOf("stop"), host.events)
  }

  @Test
  fun `link session ending after start fails finalize promptly without waiting for config timeout`() {
    probed()
    finalize()
    val attemptId = host.sessionRequest!!.attemptId
    host.onStarted!!()

    flow.onLinkSessionEnded(attemptId, "BOARD_READY_TIMEOUT", "Board telemetry unavailable")

    assertEquals("BOARD_READY_TIMEOUT" to "Board telemetry unavailable", error)
    assertNull(host.armedBoardId)
    assertEquals(0, scheduler.pendingCount)
    assertFalse(flow.isLinking)
    assertEquals(listOf("stop", "start"), host.events)
    assertEquals(listOf(true, false, true, false), host.linking)
    error = null
    finalize()
    assertEquals("PROBE_NOT_FOUND", error!!.first)
  }

  @Test
  fun `link session ending during motor config fails finalize promptly without waiting for motor timeout`() {
    probed()
    finalize()
    val attemptId = host.sessionRequest!!.attemptId
    host.onStarted!!()
    flow.onFreshConfigPersisted("board-1", BoardLinkConfigKind.Board, attemptId)

    flow.onLinkSessionEnded(attemptId, "DISCONNECTED", "Board disconnected")

    assertEquals("DISCONNECTED" to "Board disconnected", error)
    assertNull(host.armedBoardId)
    assertEquals(0, scheduler.pendingCount)
    assertFalse(flow.isLinking)
  }

  @Test
  fun `stale link session end from a cancelled attempt does not abort a retry`() {
    probed("probe-1")
    finalize("probe-1")
    val firstAttemptId = host.sessionRequest!!.attemptId
    host.onStarted!!()
    flow.cancel("probe-1", "js_cancelled")
    error = null

    probed("probe-2")
    finalize("probe-2")
    val secondAttemptId = host.sessionRequest!!.attemptId
    host.onStarted!!()

    flow.onLinkSessionEnded(firstAttemptId, "BOARD_READY_TIMEOUT", "Board telemetry unavailable")
    assertNull(error)

    flow.onFreshConfigPersisted("board-1", BoardLinkConfigKind.Board, secondAttemptId)
    flow.onFreshConfigPersisted("board-1", BoardLinkConfigKind.Motor, secondAttemptId)
    assertEquals(4, linked!!["linkVersion"])
    assertEquals("board-1", host.armedBoardId)
  }
}
