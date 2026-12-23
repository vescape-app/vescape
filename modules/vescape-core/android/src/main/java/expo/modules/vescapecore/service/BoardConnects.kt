package expo.modules.vescapecore.service

import android.content.Context
import android.util.Log
import androidx.annotation.AnyThread
import androidx.annotation.MainThread
import app.vescape.core.connection.BoardConnectArbiter
import app.vescape.core.connection.BoardConnectEffect
import app.vescape.core.connection.BoardConnectError
import app.vescape.core.connection.BoardConnectEvent
import app.vescape.core.connection.BoardConnectFacts
import app.vescape.core.connection.BoardConnectOrigin
import app.vescape.core.connection.BoardConnectState
import expo.modules.kotlin.exception.CodedException
import expo.modules.vescapecore.connection.BoardSessionController
import expo.modules.vescapecore.connection.buildSessionConfig
import expo.modules.vescapecore.telemetry.AppDataRepository
import expo.modules.vescapecore.virtualboard.VirtualBoards
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** @parity /modules/vescape-core/ios/connection/BoardConnects.swift `BoardStartRequest` */
internal class BoardStartRequest(
    val origin: BoardConnectOrigin,
    val boardId: String? = null,
    val load: suspend (onBoardKnown: (String) -> Unit) -> SessionConfig,
    val onBegun: () -> Unit = {},
    val onRejected: (code: String, message: String) -> Unit = { _, message ->
        Log.i(VESC_SESSION_TAG, "${origin.wire} connect skipped: $message")
    },
    val onSuccess: () -> Unit = {},
    val onError: (code: String, message: String) -> Unit = { _, message ->
        Log.w(VESC_SESSION_TAG, "${origin.wire} connect failed: $message")
    },
) {
    var job: Job? = null
    var config: SessionConfig? = null
}

/** @parity /modules/vescape-core/ios/connection/BoardConnects.swift */
internal class BoardConnects private constructor(val context: Context) {
    private class PendingBegin(
        val token: Long,
        val start: PendingStart,
        val onBegun: () -> Unit,
        val onRejected: (String, String) -> Unit,
    )

    private val arbiter = BoardConnectArbiter(::run)
    private val requests = HashMap<Long, BoardStartRequest>()
    private val linkStarts = HashMap<Long, PendingStart>()
    private var pendingBegin: PendingBegin? = null

    private val runningController: BoardSessionController?
        get() = BoardSessionHost.controller?.takeUnless { it.isStopping }

    @get:MainThread
    val state: BoardConnectState get() = arbiter.state

    @get:MainThread
    val connectPending: Boolean get() = arbiter.state is BoardConnectState.Resolving || pendingBegin != null

    @AnyThread
    fun start(request: BoardStartRequest) = onMain {
        val token = arbiter.nextToken()
        requests[token] = request
        arbiter.dispatch(BoardConnectEvent.Start(token, request.origin, request.boardId, facts(request.boardId)))
    }

    @AnyThread
    fun launch() = start(
        BoardStartRequest(BoardConnectOrigin.Launch, load = ::loadSelectedBoard),
    )

    @AnyThread
    fun connectFromNotification() = start(
        BoardStartRequest(BoardConnectOrigin.Notification, load = ::loadSelectedBoard),
    )

    @AnyThread
    fun autoStart(address: String) = start(
        BoardStartRequest(
            BoardConnectOrigin.AutoStart,
            load = { onBoardKnown ->
                val boardId = companionBoardIdForAddress(AppDataRepository.get(context).getBoards(), address)
                    ?: throw CodedException("NO_BOARD", "No Board matches the device that appeared", null)
                onBoardKnown(boardId)
                buildSessionConfig(context, boardId, recordingEnabled = false)
            },
        ),
    )

    @AnyThread
    fun startLinkSession(start: PendingStart) = onMain {
        val token = arbiter.nextToken()
        linkStarts[token] = start
        arbiter.dispatch(BoardConnectEvent.StartLinkSession(token))
    }

    @AnyThread
    fun stop(byRider: Boolean, onStopped: () -> Unit = {}) = onMain {
        arbiter.dispatch(BoardConnectEvent.Stop(byRider))
        onStopped()
    }

    @AnyThread
    fun linkingChanged(active: Boolean) = onMain { arbiter.dispatch(BoardConnectEvent.LinkingChanged(active)) }

    @AnyThread
    fun boardSelected(boardId: String?) = onMain { arbiter.dispatch(BoardConnectEvent.BoardSelected(boardId)) }

    @AnyThread
    fun settingTurnedOff(origin: BoardConnectOrigin) =
        onMain { arbiter.dispatch(BoardConnectEvent.SettingTurnedOff(origin)) }

    @MainThread
    fun sessionConnected(token: Long) = arbiter.dispatch(BoardConnectEvent.SessionConnected(token))

    @MainThread
    fun sessionEnded(token: Long) = arbiter.dispatch(BoardConnectEvent.SessionEnded(token))

    @MainThread
    fun claimPendingBegin() {
        val controller = runningController ?: return
        val claimed = pendingBegin ?: return
        pendingBegin = null
        controller.beginSession(claimed.token, claimed.start)
        claimed.onBegun()
    }

    @MainThread
    private fun run(effect: BoardConnectEffect) {
        when (effect) {
            is BoardConnectEffect.Load -> load(effect.token, effect.origin)
            is BoardConnectEffect.Begin -> begin(effect)
            is BoardConnectEffect.End -> end(effect.token)
            is BoardConnectEffect.BeginLinkSession -> linkStarts.remove(effect.token)?.let { start ->
                begin(PendingBegin(effect.token, start, onBegun = {}, onRejected = start.onError))
            }
            BoardConnectEffect.EndLinkSession -> end(pendingBegin?.token)
            is BoardConnectEffect.StoreManualDisconnect ->
                ManualDisconnectAutoStartGate.suppress(context, effect.boardId)
            BoardConnectEffect.ClearManualDisconnect -> ManualDisconnectAutoStartGate.clear(context)
            is BoardConnectEffect.Reject -> reject(effect.token, effect.error)
            BoardConnectEffect.RetryLaunch -> launch()
            BoardConnectEffect.NothingToDo -> releaseIdleService()
        }
    }

    private fun load(token: Long, origin: BoardConnectOrigin) {
        val request = requests[token] ?: return
        if (origin == BoardConnectOrigin.AutoStart) {
            val result = CoreForegroundServiceLauncher.startForAutoStart(context)
            if (!result.started) return loadFailed(token, result.connectError("Auto start service start skipped"))
        }
        request.job = BoardSessionHost.appDataScope.launch {
            try {
                val config = request.load { boardId ->
                    onMain { arbiter.dispatch(BoardConnectEvent.BoardKnown(token, boardId)) }
                }
                CoreForegroundServiceLauncher.boardSessionRefusal(context, startsWithoutBluetooth(config))?.let {
                    onMain { loadFailed(token, it.connectError("Board session service start skipped")) }
                    return@launch
                }
                onMain { loaded(token, request, config) }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                onMain { loadFailed(token, connectError(error)) }
            }
        }
    }

    private suspend fun loadSelectedBoard(onBoardKnown: (String) -> Unit): SessionConfig {
        val boardId = AppDataRepository.get(context).getTypedSettings().selectedBoardId
            ?: throw CodedException("NO_BOARD", "No Board is selected", null)
        onBoardKnown(boardId)
        return buildSessionConfig(context, boardId, recordingEnabled = false)
    }

    private fun loaded(token: Long, request: BoardStartRequest, config: SessionConfig) {
        val boardId = config.appBoardId ?: return loadFailed(token, BoardConnectError("NO_BOARD", "No Board to connect"))
        request.config = config
        val enabled = when (request.origin) {
            BoardConnectOrigin.Launch -> config.appSettings?.autoConnect == true
            BoardConnectOrigin.AutoStart -> config.appSettings?.companionPresenceEnabled == true
            else -> true
        }
        arbiter.dispatch(BoardConnectEvent.Loaded(token, boardId, facts(boardId, enabled)))
    }

    private fun loadFailed(token: Long, error: BoardConnectError) =
        arbiter.dispatch(BoardConnectEvent.LoadFailed(token, error))

    private fun facts(boardId: String?, enabled: Boolean = true) = BoardConnectFacts(
        enabled = enabled,
        manualDisconnect = ManualDisconnectAutoStartGate.isSuppressed(context, boardId),
        restartWindow = CompanionRestartGate.isSuppressed(context),
    )

    private fun begin(effect: BoardConnectEffect.Begin) {
        val request = requests.remove(effect.token) ?: return
        val config = request.config ?: return
        if (effect.origin == BoardConnectOrigin.AutoStart) selectBoard(effect.boardId)
        begin(
            PendingBegin(
                effect.token,
                PendingStart(config, request.onSuccess, request.onError),
                request.onBegun,
                request.onRejected,
            ),
        )
    }

    private fun begin(next: PendingBegin) {
        val superseded = pendingBegin
        pendingBegin = next
        superseded?.reject(BoardConnectError.SessionEnded)
        if (runningController?.isForeground != true) {
            val result = CoreForegroundServiceLauncher.startBoardSession(
                context,
                startsWithoutBluetooth(next.start.boardConfig),
            )
            if (!result.started) {
                pendingBegin = null
                sessionEnded(next.token)
                next.reject(result.connectError("Board session service start skipped"))
                BoardSessionHost.controller?.endSession()
                return
            }
        }
        claimPendingBegin()
    }

    private fun end(token: Long?) {
        val waiting = pendingBegin?.takeIf { it.token == token }
        if (waiting != null) {
            pendingBegin = null
            waiting.reject(BoardConnectError.SessionEnded)
            releaseIdleService()
            return
        }
        BoardSessionHost.controller?.endSession()
    }

    private fun PendingBegin.reject(error: BoardConnectError) = onRejected(error.code, error.message)

    private fun reject(token: Long, error: BoardConnectError) {
        linkStarts.remove(token)?.onError(error.code, error.message)
        val request = requests.remove(token) ?: return
        request.job?.cancel()
        request.onRejected(error.code, error.message)
    }

    private fun selectBoard(boardId: String) {
        BoardSessionHost.appDataScope.launch {
            AppDataRepository.get(context).setSelectedBoardId(boardId)
            BoardSessionHost.liveStateChanged?.invoke()
        }
    }

    private fun releaseIdleService() {
        runningController?.reassertForeground()
    }

    private fun startsWithoutBluetooth(config: SessionConfig): Boolean =
        config.virtualBoardId() != null && VirtualBoards.settings(context).available

    private fun connectError(error: Exception): BoardConnectError = when (error) {
        is CodedException -> BoardConnectError(error.code, error.message ?: "Board connect failed")
        is IllegalArgumentException -> BoardConnectError("NO_LINK", error.message ?: "Board has no Board Link")
        else -> BoardConnectError("ERROR", error.message ?: "Board connect failed")
    }

    private fun ForegroundServiceLaunchResult.connectError(prefix: String) =
        BoardConnectError(errorCode(), errorMessage(prefix))

    private fun onMain(block: () -> Unit) = BoardSessionHost.onMain(block)

    companion object {
        @Volatile
        private var instance: BoardConnects? = null

        @AnyThread
        fun get(context: Context): BoardConnects = instance ?: synchronized(this) {
            instance ?: BoardConnects(context.applicationContext).also { instance = it }
        }
    }
}

internal fun companionBoardIdForAddress(
    boards: List<Map<String, Any?>>,
    address: String,
): String? = boards.firstNotNullOfOrNull { board ->
    val link = board["link"] as? Map<*, *> ?: return@firstNotNullOfOrNull null
    val bleId = link["bleId"] as? String ?: return@firstNotNullOfOrNull null
    (board["id"] as? String)?.takeIf { VirtualBoards.companionAddress(bleId).equals(address, ignoreCase = true) }
}
