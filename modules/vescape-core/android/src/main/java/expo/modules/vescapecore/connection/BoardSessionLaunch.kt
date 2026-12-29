package expo.modules.vescapecore.connection

import android.content.Context
import app.vescape.core.connection.BoardConnectOrigin
import expo.modules.vescapecore.runtime.SessionEventRouter
import expo.modules.vescapecore.service.BoardConnects
import expo.modules.vescapecore.service.BoardStartRequest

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
  fun connectSavedBoardLink(context: Context, boardId: String?) {
    if (boardId == null || !PendingLinkConnect.consume(boardId)) return
    val appCtx = context.applicationContext
    BoardConnects.get(appCtx).start(
      BoardStartRequest(
        BoardConnectOrigin.LinkFinished,
        boardId,
        load = { buildSessionConfig(appCtx, boardId, requestedDebugRecordingEnabled) },
        onError = { _, message ->
          SessionEventRouter.shared.dispatch("onError", mapOf("message" to message))
        },
      ),
    )
  }
}
