package expo.modules.vescapecore.connection

import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.annotation.MainThread
import app.vescape.core.connection.BoardLinkFlow
import app.vescape.core.connection.BoardLinkHost
import app.vescape.core.connection.BoardLinkSessionRequest
import app.vescape.core.runtime.DiagnosticsSink
import app.vescape.core.runtime.LinkIdentity
import expo.modules.vescapecore.protocol.VescGattClient
import expo.modules.vescapecore.runtime.HandlerScheduler
import expo.modules.vescapecore.service.BoardProbeAutoStartGate
import expo.modules.vescapecore.service.CoreForegroundService
import expo.modules.vescapecore.service.SessionConfig
import expo.modules.vescapecore.telemetry.TelemetryRepository
import expo.modules.vescapecore.virtualboard.VirtualBoards
import expo.modules.vescapecore.virtualboard.isVirtualBoardId

/**
 * @parity /modules/vescape-core/ios/connection/BoardLinking.swift `ServiceBoardLinkHost`
 */
@MainThread
private class ServiceBoardLinkHost(
  private val context: Context,
  private val handler: Handler,
  private val onProgress: (Map<String, Any?>) -> Unit,
) : BoardLinkHost {
  override fun stopBoardSession(onStopped: () -> Unit) {
    CoreForegroundService.stopBoardSession(context) { handler.post(onStopped) }
  }

  override fun startLinkSession(
    request: BoardLinkSessionRequest,
    onStarted: () -> Unit,
    onFailed: (String, String) -> Unit,
  ) {
    val candidate = request.candidate
    CoreForegroundService.startBoardSession(
      context,
      SessionConfig(
        appBoardId = request.boardId,
        deviceId = request.bleId,
        deviceName = "Board Probe",
        transport = candidate.transport,
        linkVersion = LinkIdentity.CURRENT_LINK_VERSION,
        hasBms = candidate.hasBms,
        vescFirmwareVersion = candidate.vescFirmwareVersion,
        refloatVersion = candidate.refloatVersion,
        refloatBaseVersion = request.refloatBaseVersion,
        pollIntervalMs = BoardLinkFlow.LINK_POLL_INTERVAL_MS,
        recordingEnabled = false,
        autoReconnect = false,
        linkAttemptId = request.attemptId,
      ),
      onSuccess = { handler.post(onStarted) },
      onError = { code, message -> handler.post { onFailed(code, message) } },
    )
  }

  override fun onProbeProgress(progress: Map<String, Any?>) = onProgress(progress)

  override fun onLinkingChanged(active: Boolean) {
    BoardProbeAutoStartGate.active = active
  }

  override fun setPendingLinkConnect(boardId: String?) {
    if (boardId == null) PendingLinkConnect.clear() else PendingLinkConnect.arm(boardId)
  }
}

/**
 * @parity /modules/vescape-core/ios/connection/BoardLinking.swift `createBoardLinkFlow`
 */
@MainThread
internal fun createBoardLinkFlow(
  context: Context,
  handler: Handler,
  onProgress: (Map<String, Any?>) -> Unit,
): BoardLinkFlow {
  val appCtx = context.applicationContext
  val scheduler = HandlerScheduler(handler)
  val diagnostics = DiagnosticsSink { name, props -> TelemetryRepository.get(appCtx).recordDiagnosticEvent(name, props) }
  val flow = BoardLinkFlow(
    scheduler = scheduler,
    host = ServiceBoardLinkHost(appCtx, handler, onProgress),
    detection = BoardLinkFlow.detector(
      scheduler,
      { bleId, listener ->
        if (isVirtualBoardId(bleId)) {
          checkNotNull(VirtualBoards.create(appCtx, bleId, handler, listener, { it() }, {})) {
            "Virtual Boards are unavailable"
          }
        } else {
          VescGattClient(appCtx, handler, { null }, listener)
        }
      },
      diagnostics,
    ),
    diagnostics = diagnostics,
  )
  CoreForegroundService.freshConfigPersisted = { boardId, kind, attemptId ->
    handler.post { flow.onFreshConfigPersisted(boardId, kind, attemptId) }
  }
  CoreForegroundService.linkConfigUnavailable = { boardId, kind, attemptId, code, message ->
    handler.post { flow.onLinkConfigUnavailable(boardId, kind, attemptId, code, message) }
  }
  CoreForegroundService.linkSessionEnded = { attemptId, code, message ->
    if (Looper.myLooper() == handler.looper) {
      flow.onLinkSessionEnded(attemptId, code, message)
    } else {
      handler.post { flow.onLinkSessionEnded(attemptId, code, message) }
    }
  }
  return flow
}
