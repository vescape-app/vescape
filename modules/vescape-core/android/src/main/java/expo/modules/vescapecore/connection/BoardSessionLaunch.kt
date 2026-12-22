package expo.modules.vescapecore.connection

import android.content.Context
import android.util.Log
import expo.modules.vescapecore.runtime.SessionEventRouter
import expo.modules.vescapecore.service.BoardProbeAutoStartGate
import expo.modules.vescapecore.service.BoardSessionHost
import expo.modules.vescapecore.service.ManualDisconnectAutoStartGate
import kotlinx.coroutines.CancellationException

private const val TAG = "VescapeCore"

/**
 * @parity /modules/vescape-core/ios/connection/BoardSessionLaunch.swift
 */
internal object BoardSessionLaunch {
  /**
   * @parity /modules/vescape-core/ios/connection/BoardSessionLaunch.swift `requestedDebugRecordingEnabled`
   */
  @Volatile
  var requestedDebugRecordingEnabled = false

  /**
   * @parity /modules/vescape-core/ios/connection/BoardSessionLaunch.swift `connectSavedBoardLink`
   */
  suspend fun connectSavedBoardLink(context: Context, boardId: String?) {
    if (boardId == null || !PendingLinkConnect.consume(boardId)) return
    if (BoardProbeAutoStartGate.active) return
    val appCtx = context.applicationContext
    ManualDisconnectAutoStartGate.clear(appCtx)
    val config = try {
      buildSessionConfig(appCtx, boardId, requestedDebugRecordingEnabled)
    } catch (error: CancellationException) {
      throw error
    } catch (error: Throwable) {
      Log.w(TAG, "Board Link saved but session config failed: ${error.message}")
      return
    }
    BoardSessionHost.startBoardSession(
      appCtx,
      config,
      onSuccess = {},
      onError = { _, message ->
        SessionEventRouter.shared.dispatch("onError", mapOf("message" to message))
      },
    )
  }
}
