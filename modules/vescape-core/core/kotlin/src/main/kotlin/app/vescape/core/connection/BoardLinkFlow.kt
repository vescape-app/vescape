package app.vescape.core.connection

import androidx.annotation.MainThread
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.runtime.Cancellable
import app.vescape.core.runtime.DiagnosticsSink
import app.vescape.core.runtime.LinkIdentity
import app.vescape.core.runtime.Scheduler

/** @parity /modules/vescape-core/core/swift/connection/BoardLinkFlow.swift `BoardLinkConfigKind` */
enum class BoardLinkConfigKind { Board, Motor }

/** @parity /modules/vescape-core/core/swift/connection/BoardLinkFlow.swift `BoardLinkSessionRequest` */
data class BoardLinkSessionRequest(
  val boardId: String,
  val bleId: String,
  val candidate: TransportDetection.Candidate,
  val refloatBaseVersion: String,
  val attemptId: Long,
)

/** @parity /modules/vescape-core/core/swift/connection/BoardLinkFlow.swift `BoardProbeHandle` */
fun interface BoardProbeHandle {
  fun cancel(reason: String)
}

/** @parity /modules/vescape-core/core/swift/connection/BoardLinkFlow.swift `BoardProbeDetection` */
fun interface BoardProbeDetection {
  fun start(
    probeId: String,
    bleId: String,
    onProgress: (Map<String, Any?>) -> Unit,
    onComplete: (TransportDetection.Result) -> Unit,
    onError: (String, String) -> Unit,
  ): BoardProbeHandle
}

/** @parity /modules/vescape-core/core/swift/connection/BoardLinkFlow.swift `BoardLinkHost` */
@MainThread
interface BoardLinkHost {
  fun stopBoardSession(onStopped: () -> Unit)
  fun startLinkSession(
    request: BoardLinkSessionRequest,
    onStarted: () -> Unit,
    onFailed: (String, String) -> Unit,
  )
  fun onProbeProgress(progress: Map<String, Any?>)
  fun onLinkingChanged(active: Boolean)
  fun setPendingLinkConnect(boardId: String?)
}

/**
 * @parity /modules/vescape-core/core/swift/connection/BoardLinkFlow.swift `BoardLinkFlow`
 * @parity /modules/vescape-core/src/index.ts `finalizeBoardLink`
 */
@MainThread
class BoardLinkFlow(
  private val scheduler: Scheduler,
  private val host: BoardLinkHost,
  private val detection: BoardProbeDetection,
  private val diagnostics: DiagnosticsSink,
  private val nowMs: () -> Long = { System.currentTimeMillis() },
) {
  private class ActiveProbe(
    val id: String,
    val onResult: (Map<String, Any?>) -> Unit,
    val onError: (String, String) -> Unit,
  ) {
    var detection: BoardProbeHandle? = null
  }

  private class Finalizing(
    val attemptId: Long,
    val probeId: String,
    val boardId: String,
    val bleId: String,
    val candidate: TransportDetection.Candidate,
    val startMs: Long,
    val onLinked: (Map<String, Any?>) -> Unit,
    val onError: (String, String) -> Unit,
  ) {
    var sessionStarted = false
    var awaitingMotorConfig = false
    var boardConfigSaved = false
    var motorConfigSettled = false
    var timeout: Cancellable? = null
  }

  private var activeProbe: ActiveProbe? = null
  private var finalizing: Finalizing? = null
  private var nextAttemptId = 0L
  private val completedProbes = mutableMapOf<String, TransportDetection.Result>()
  private var linkingReported = false

  val isLinking: Boolean
    get() = activeProbe != null || finalizing != null

  fun probe(
    probeId: String,
    bleId: String,
    onResult: (Map<String, Any?>) -> Unit,
    onError: (String, String) -> Unit,
  ) {
    cancel(null, "replaced")
    val active = ActiveProbe(probeId, onResult, onError)
    activeProbe = active
    reportLinking()
    host.stopBoardSession {
      if (activeProbe !== active) return@stopBoardSession
      active.detection = detection.start(
        probeId,
        bleId,
        { progress -> if (activeProbe === active) host.onProbeProgress(progress) },
        { result ->
          if (activeProbe === active) {
            activeProbe = null
            completedProbes[probeId] = result
            reportLinking()
            onResult(probeResultToBridge(result))
          }
        },
        { code, message ->
          if (activeProbe === active) {
            activeProbe = null
            reportLinking()
            onError(code, message)
          }
        },
      )
    }
  }

  fun finalize(
    probeId: String,
    boardId: String,
    bleId: String,
    rawTransport: Any?,
    onLinked: (Map<String, Any?>) -> Unit,
    onError: (String, String) -> Unit,
  ) {
    val result = completedProbes[probeId]
      ?: return onError("PROBE_NOT_FOUND", "Board Probe is no longer finalizable")
    val transport = BoardTransport.fromBridge(rawTransport)
      ?: return onError("PROBE_CANDIDATE_INVALID", "Invalid Board Transport")
    val candidate = result.candidates.firstOrNull { it.transport == transport }
      ?: return onError("PROBE_CANDIDATE_UNVERIFIED", "Candidate was not confirmed by this Board Probe")
    val baseVersion = candidate.refloatBaseVersion?.takeIf { it.isNotEmpty() }
      ?: return onError("PROBE_CONFIG_IDENTITY_MISSING", "Refloat Tune Compatibility is required")
    val previous = finalizing
    val attemptId = ++nextAttemptId
    val state = Finalizing(attemptId, probeId, boardId, bleId, candidate, nowMs(), onLinked, onError)
    finalizing = state
    reportLinking()
    emitFinalizeProgress(state, "session")
    val request = BoardLinkSessionRequest(boardId, bleId, candidate, baseVersion, attemptId)
    if (previous == null) return startLinkSession(state, request)
    endFinalize(previous, FinalizeEnd.Failed("PROBE_CANCELLED", "Board Probe cancelled")) {
      if (finalizing === state) startLinkSession(state, request)
    }
  }

  private fun startLinkSession(state: Finalizing, request: BoardLinkSessionRequest) {
    host.startLinkSession(
      request,
      {
        if (finalizing !== state) return@startLinkSession
        state.sessionStarted = true
        emitFinalizeProgress(state, "config")
        if (state.boardConfigSaved) {
          awaitMotorConfig(state)
        } else {
          state.timeout = scheduler.postDelayed(CONFIG_TIMEOUT_MS) {
            if (finalizing === state) {
              endFinalize(state, FinalizeEnd.Failed("PROBE_CONFIG_TIMEOUT", "Full Refloat config was not acquired"))
            }
          }
        }
      },
      { code, message -> if (finalizing === state) endFinalize(state, FinalizeEnd.Failed(code, message)) },
    )
  }

  fun onFreshConfigPersisted(boardId: String, kind: BoardLinkConfigKind, attemptId: Long) {
    val state = finalizing?.takeIf { it.boardId == boardId && it.attemptId == attemptId } ?: return
    when (kind) {
      BoardLinkConfigKind.Board -> {
        state.boardConfigSaved = true
        if (state.sessionStarted && !state.awaitingMotorConfig) awaitMotorConfig(state)
      }
      BoardLinkConfigKind.Motor -> motorConfigSettled(state)
    }
  }

  fun onLinkConfigUnavailable(boardId: String, kind: BoardLinkConfigKind, attemptId: Long, code: String, message: String) {
    val state = finalizing?.takeIf { it.boardId == boardId && it.attemptId == attemptId } ?: return
    when (kind) {
      BoardLinkConfigKind.Board -> endFinalize(
        state,
        FinalizeEnd.Failed("PROBE_CONFIG_UNSUPPORTED", "Refloat config could not be decoded ($code): $message"),
      )
      BoardLinkConfigKind.Motor -> {
        diagnostics.record(
          "board_link_motor_config_unavailable",
          mapOf(
            "message" to "Board Link continues without VESC motor config",
            "probe_id" to state.probeId,
            "code" to code,
            "detail" to message,
          ),
        )
        motorConfigSettled(state)
      }
    }
  }

  private fun motorConfigSettled(state: Finalizing) {
    state.motorConfigSettled = true
    if (state.awaitingMotorConfig) endFinalize(state, FinalizeEnd.Linked)
  }

  fun onLinkSessionEnded(attemptId: Long, code: String, message: String) {
    val state = finalizing?.takeIf { it.attemptId == attemptId } ?: return
    endFinalize(state, FinalizeEnd.Failed(code, message), stopSession = false)
  }

  fun cancel(probeId: String?, reason: String) {
    host.setPendingLinkConnect(null)
    if (probeId != null) completedProbes.remove(probeId)
    activeProbe?.takeIf { probeId == null || it.id == probeId }?.let { active ->
      activeProbe = null
      active.detection?.cancel(reason)
      reportLinking()
      active.onError("PROBE_CANCELLED", "Board Probe cancelled")
    }
    finalizing?.takeIf { probeId == null || it.probeId == probeId }?.let {
      endFinalize(it, FinalizeEnd.Failed("PROBE_CANCELLED", "Board Probe cancelled"))
    }
  }

  private fun awaitMotorConfig(state: Finalizing) {
    state.awaitingMotorConfig = true
    state.timeout?.cancel()
    state.timeout = null
    emitFinalizeProgress(state, "motor-config")
    if (state.motorConfigSettled) {
      endFinalize(state, FinalizeEnd.Linked)
      return
    }
    state.timeout = scheduler.postDelayed(MOTOR_CONFIG_TIMEOUT_MS) {
      if (finalizing === state) {
        endFinalize(
          state,
          FinalizeEnd.Failed(
            "PROBE_MOTOR_CONFIG_TIMEOUT",
            "VESC motor config was not acquired",
          ),
        )
      }
    }
  }

  private sealed interface FinalizeEnd {
    object Linked : FinalizeEnd

    data class Failed(val code: String, val message: String) : FinalizeEnd
  }

  private fun endFinalize(
    state: Finalizing,
    end: FinalizeEnd,
    stopSession: Boolean = true,
    then: () -> Unit = {},
  ) {
    if (finalizing === state) finalizing = null
    state.timeout?.cancel()
    state.timeout = null
    completedProbes.remove(state.probeId)
    val elapsedMs = nowMs() - state.startMs
    when (end) {
      FinalizeEnd.Linked -> {
        host.setPendingLinkConnect(state.boardId)
        diagnostics.record(
          "board_link_finalized",
          mapOf("message" to "Board Link finalized", "probe_id" to state.probeId, "elapsed_ms" to elapsedMs),
        )
      }
      is FinalizeEnd.Failed -> diagnostics.record(
        "board_link_finalize_failed",
        mapOf(
          "message" to "Board Link finalize failed",
          "probe_id" to state.probeId,
          "code" to end.code,
          "elapsed_ms" to elapsedMs,
        ),
      )
    }
    val finish = {
      reportLinking()
      when (end) {
        FinalizeEnd.Linked -> state.onLinked(linkToBridge(state))
        is FinalizeEnd.Failed -> state.onError(end.code, end.message)
      }
      then()
    }
    if (stopSession) host.stopBoardSession(finish) else finish()
  }

  private fun emitFinalizeProgress(state: Finalizing, step: String) {
    host.onProbeProgress(
      mapOf(
        "probeId" to state.probeId,
        "step" to step,
        "elapsedMs" to nowMs() - state.startMs,
        "transport" to BoardTransport.toBridge(state.candidate.transport),
      ),
    )
  }

  private fun reportLinking() {
    val linking = isLinking
    if (linking == linkingReported) return
    linkingReported = linking
    host.onLinkingChanged(linking)
  }

  companion object {
    const val CONFIG_TIMEOUT_MS = 30_000L
    const val MOTOR_CONFIG_TIMEOUT_MS = 20_000L
    const val LINK_POLL_INTERVAL_MS = 100L

    fun detector(
      scheduler: Scheduler,
      openTransport: (bleId: String, listener: SessionTransportListener) -> SessionTransport,
      diagnostics: DiagnosticsSink,
    ): BoardProbeDetection = BoardProbeDetection { probeId, bleId, onProgress, onComplete, onError ->
      val detector = BoardTransportDetector(
        scheduler = scheduler,
        probeId = probeId,
        deviceId = bleId,
        openTransport = { listener -> openTransport(bleId, listener) },
        diagnostics = diagnostics,
        onProgress = onProgress,
        onComplete = onComplete,
        onError = onError,
      )
      detector.start()
      BoardProbeHandle { reason -> detector.cancel(reason) }
    }

    private fun probeResultToBridge(result: TransportDetection.Result): Map<String, Any?> = mapOf(
      "outcome" to when (result.outcome) {
        is TransportDetection.Outcome.Resolved -> "resolved"
        is TransportDetection.Outcome.NeedsPick -> "needs-pick"
        TransportDetection.Outcome.None -> "none"
      },
      "transport" to BoardTransport.toBridge(result.resolvedTransport),
      "candidates" to result.candidates.map {
        mapOf(
          "transport" to BoardTransport.toBridge(it.transport),
          "hasBms" to it.hasBms,
          "vescFirmwareVersion" to it.vescFirmwareVersion,
          "refloatVersion" to it.refloatVersion,
          "refloatBaseVersion" to it.refloatBaseVersion,
          "controllerId" to it.controllerId,
        )
      },
    )

    private fun linkToBridge(state: Finalizing): Map<String, Any?> = mapOf(
      "linkVersion" to LinkIdentity.CURRENT_LINK_VERSION,
      "bleId" to state.bleId,
      "transport" to BoardTransport.toBridge(state.candidate.transport),
      "hasBms" to state.candidate.hasBms,
      "vescFirmwareVersion" to state.candidate.vescFirmwareVersion,
      "refloatVersion" to state.candidate.refloatVersion,
      "refloatBaseVersion" to state.candidate.refloatBaseVersion,
      "controllerId" to state.candidate.controllerId,
    )
  }
}
