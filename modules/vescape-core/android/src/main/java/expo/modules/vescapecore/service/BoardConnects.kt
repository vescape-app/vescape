package expo.modules.vescapecore.service

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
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
import app.vescape.core.connection.BoardReach
import app.vescape.core.connection.LinkedBoard
import expo.modules.kotlin.exception.CodedException
import expo.modules.vescapecore.connection.BoardPresenceScanner
import expo.modules.vescapecore.connection.BoardSessionController
import expo.modules.vescapecore.connection.PendingLinkConnect
import expo.modules.vescapecore.connection.ScanBudget
import expo.modules.vescapecore.connection.buildSessionConfig
import expo.modules.vescapecore.recording.RecordingStorageFailure
import expo.modules.vescapecore.runtime.HandlerScheduler
import expo.modules.vescapecore.telemetry.AppDataRepository
import expo.modules.vescapecore.virtualboard.VirtualBoards
import expo.modules.vescapecore.virtualboard.isVirtualBoardId
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** @parity /modules/vescape-core/ios/connection/BoardConnects.swift `BoardStartRequest` */
internal class BoardStartRequest(
    val origin: BoardConnectOrigin,
    val boardId: String? = null,
    @get:MainThread val onLoading: () -> Unit = {},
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
    private data class WaitingBoard(val token: Long, val bleId: String)

    private class PendingBegin(
        val token: Long,
        val start: PendingStart,
        val onBegun: () -> Unit,
        val onRejected: (String, String) -> Unit,
    )

    val selection = BoardSelection { AppDataRepository.get(context).setSelectedBoardId(it) }
    private val arbiter = BoardConnectArbiter(::run)
    private val requests = HashMap<Long, BoardStartRequest>()
    private val linkStarts = HashMap<Long, PendingStart>()
    private var pendingBegin: PendingBegin? = null
    private var boardSetupOpen = false
    private var watching = false
    private var waitingBoard: WaitingBoard? = null
    private var linkedBleIds = emptySet<String>()
    private var linkedBoardsRead = 0L
    private val handler = Handler(Looper.getMainLooper())
    private val reach = BoardReach(HandlerScheduler(handler), SystemClock::elapsedRealtime) {
        BoardSessionHost.boardsInReach = it
        BoardSessionHost.liveStateChanged?.invoke()
    }
    private val presence = BoardPresenceScanner(context, handler, ScanBudget.shared, object : BoardPresenceScanner.Listener {
        override fun onSeen(bleId: String, rssi: Int) {
            reach.seen(bleId, rssi)
            waitingBoard?.takeIf { it.bleId.equals(bleId, ignoreCase = true) }?.let(::waitingBoardNearby)
        }

        override fun onWithdrawn(bleId: String) = reach.withdrawn(bleId)

        override fun onBluetoothOff() = reach.radioLost()

        override fun onBlind() {
            reach.radioLost()
            waitingBoard?.takeUnless { isVirtualBoardId(it.bleId) }?.let(::waitingBoardNearby)
        }
    })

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
        val enabled = request.origin != BoardConnectOrigin.Launch || launchAllowed
        dispatch(BoardConnectEvent.Start(token, request.origin, request.boardId, facts(request.boardId, enabled)))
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
        dispatch(BoardConnectEvent.StartLinkSession(token))
    }

    @AnyThread
    fun stop(byRider: Boolean, onStopped: () -> Unit = {}) = onMain {
        dispatch(BoardConnectEvent.Stop(byRider))
        onStopped()
    }

    @AnyThread
    fun linkingChanged(active: Boolean) = onMain { dispatch(BoardConnectEvent.LinkingChanged(active)) }

    @AnyThread
    fun boardSelected(boardId: String?) = onMain {
        dispatch(BoardConnectEvent.BoardSelected(boardId))
        linkedBoardsChanged()
    }

    @AnyThread
    fun boardChanged(boardId: String, bleId: String?) = onMain {
        val waiting = arbiter.state as? BoardConnectState.Waiting
        val sameLink = waiting?.boardId == boardId && requests[waiting.token]?.config?.deviceId == bleId
        if (!sameLink) dispatch(BoardConnectEvent.BoardChanged(boardId))
        linkedBoardsChanged()
    }

    @AnyThread
    fun linkedBoardsChanged() = onMain { if (watching) readLinkedBoards() }

    @AnyThread
    fun disallow(origin: BoardConnectOrigin) = onMain { dispatch(BoardConnectEvent.Disallowed(origin)) }

    @MainThread
    fun visibilityChanged() {
        if (BoardSessionHost.appVisible) launch() else disallow(BoardConnectOrigin.Launch)
    }

    @MainThread
    fun appResumed() {
        presence.retry()
        if (arbiter.state == BoardConnectState.Idle) launch()
    }

    @MainThread
    fun boardSetupChanged(open: Boolean) {
        if (boardSetupOpen == open) return
        boardSetupOpen = open
        if (open) disallow(BoardConnectOrigin.Launch) else launch()
    }

    @MainThread
    fun sessionConnected(token: Long) = dispatch(BoardConnectEvent.SessionConnected(token))

    @MainThread
    fun sessionEnded(token: Long) = dispatch(BoardConnectEvent.SessionEnded(token))

    @MainThread
    fun claimPendingBegin() {
        val controller = runningController ?: return
        val claimed = pendingBegin ?: return
        pendingBegin = null
        controller.beginSession(claimed.token, claimed.start)
        claimed.onBegun()
    }

    @MainThread
    private fun dispatch(event: BoardConnectEvent) {
        arbiter.dispatch(event)
        syncPresence()
    }

    private fun syncPresence() {
        val watch = BoardSessionHost.appVisible && !boardSetupOpen && arbiter.state.leavesRadioFree
        if (watch != watching) {
            watching = watch
            if (watch) readLinkedBoards() else setLinkedBoards(emptyList(), null)
        }
        val waiting = (arbiter.state as? BoardConnectState.Waiting)?.takeIf { watch }?.let { state ->
            requests[state.token]?.config?.deviceId?.let { WaitingBoard(state.token, it) }
        }
        val began = waiting != null && waiting != waitingBoard
        waitingBoard = waiting
        presence.watch(if (watch) linkedBleIds + setOfNotNull(waiting?.bleId) else emptySet())
        if (!began) return
        if (presence.isAnnounced(waiting.bleId)) waitingBoardNearby(waiting) else presence.retry()
    }

    private fun waitingBoardNearby(board: WaitingBoard) = dispatch(BoardConnectEvent.BoardNearby(board.token))

    private fun readLinkedBoards() {
        val read = ++linkedBoardsRead
        BoardSessionHost.appDataScope.launch {
            try {
                val repo = AppDataRepository.get(context)
                val boards = linkedBoards(repo.getBoards())
                val selectedBoardId = repo.getTypedSettings().selectedBoardId
                onMain {
                    if (read != linkedBoardsRead || !watching) return@onMain
                    setLinkedBoards(boards, selectedBoardId)
                    syncPresence()
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                RecordingStorageFailure.reportRead("linked_boards_read", error)
            }
        }
    }

    private fun setLinkedBoards(boards: List<LinkedBoard>, selectedBoardId: String?) {
        linkedBleIds = boards.mapTo(LinkedHashSet()) { it.bleId }
        reach.setBoards(boards, selectedBoardId)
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
            BoardConnectEffect.TryLaunch -> launch()
            BoardConnectEffect.NothingToDo -> releaseIdleService()
        }
    }

    private fun load(token: Long, origin: BoardConnectOrigin) {
        val request = requests[token] ?: return
        if (origin == BoardConnectOrigin.AutoStart) {
            val result = CoreForegroundServiceLauncher.startForAutoStart(context)
            if (!result.started) return loadFailed(token, result.connectError("Auto start service start skipped"))
        }
        request.onLoading()
        request.job = BoardSessionHost.appDataScope.launch {
            try {
                val config = request.load { boardId ->
                    onMain { dispatch(BoardConnectEvent.BoardKnown(token, boardId)) }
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
            BoardConnectOrigin.Launch -> launchAllowed && config.appSettings?.autoConnect == true
            BoardConnectOrigin.AutoStart -> config.appSettings?.companionPresenceEnabled == true
            else -> true
        }
        val canScan = config.deviceId?.let(presence::canScan) == true
        dispatch(BoardConnectEvent.Loaded(token, boardId, facts(boardId, enabled).copy(canScan = canScan)))
    }

    private fun loadFailed(token: Long, error: BoardConnectError) =
        dispatch(BoardConnectEvent.LoadFailed(token, error))

    private val launchAllowed: Boolean
        get() = BoardSessionHost.appVisible && !boardSetupOpen && !PendingLinkConnect.isArmed

    private fun facts(boardId: String?, enabled: Boolean) = BoardConnectFacts(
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
        if (request.origin == BoardConnectOrigin.Rider) linkedBoardsChanged()
        request.onRejected(error.code, error.message)
    }

    private fun selectBoard(boardId: String) {
        val ticket = selection.nextTicket()
        BoardSessionHost.appDataScope.launch {
            selection.store(ticket, boardId)
            BoardSessionHost.liveStateChanged?.invoke()
        }
    }

    private fun releaseIdleService() {
        runningController?.takeIf { it.isForeground }?.reassertForeground()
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

/** @parity /modules/vescape-core/ios/connection/BoardConnects.swift `linkedBoards` */
private fun linkedBoards(boards: List<Map<String, Any?>>): List<LinkedBoard> = boards.mapNotNull { board ->
    val boardId = board["id"] as? String
    val bleId = (board["link"] as? Map<*, *>)?.get("bleId") as? String
    if (boardId == null || bleId == null) return@mapNotNull null
    LinkedBoard(boardId, bleId, announcesOnce = isVirtualBoardId(bleId))
}

internal fun companionBoardIdForAddress(
    boards: List<Map<String, Any?>>,
    address: String,
): String? = boards.firstNotNullOfOrNull { board ->
    val link = board["link"] as? Map<*, *> ?: return@firstNotNullOfOrNull null
    val bleId = link["bleId"] as? String ?: return@firstNotNullOfOrNull null
    (board["id"] as? String)?.takeIf { VirtualBoards.companionAddress(bleId).equals(address, ignoreCase = true) }
}
