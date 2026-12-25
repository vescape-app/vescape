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
import app.vescape.core.standalone.StandaloneRecordingIntent
import app.vescape.core.standalone.WatchSessionStatus
import app.vescape.core.standalone.WatchTakeoverStart
import app.vescape.core.standalone.YieldedReply
import expo.modules.kotlin.exception.CodedException
import expo.modules.vescapecore.connection.BoardPresenceScanner
import expo.modules.vescapecore.connection.BoardSessionController
import expo.modules.vescapecore.connection.BoardSessionLaunch
import expo.modules.vescapecore.connection.PendingLinkConnect
import expo.modules.vescapecore.connection.ScanBudget
import expo.modules.vescapecore.connection.buildSessionConfig
import expo.modules.vescapecore.recording.RecordingStorageFailure
import expo.modules.vescapecore.runtime.HandlerScheduler
import expo.modules.vescapecore.runtime.SessionEventRouter
import expo.modules.vescapecore.telemetry.AppDataRepository
import expo.modules.vescapecore.virtualboard.VirtualBoards
import expo.modules.vescapecore.virtualboard.isVirtualBoardId
import expo.modules.vescapecore.watch.WatchLastBatteryPusher
import expo.modules.vescapecore.watch.WatchStandaloneConfigPusher
import expo.modules.vescapecore.withStorageWrite
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

private const val HELD_BOARD_LOOKUP_MS = 3_000L

/** @parity /modules/vescape-core/ios/connection/BoardConnects.swift `phoneBusyTakeoverMessage` */
internal const val PHONE_BUSY_TAKEOVER_MESSAGE = "The phone is connected to another Board. Disconnect it first."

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
    private var linkedBoards = emptyList<LinkedBoard>()
    private var linkedBoardsRead = 0L
    private val handler = Handler(Looper.getMainLooper())
    private val reach = BoardReach(HandlerScheduler(handler), SystemClock::elapsedRealtime) {
        BoardSessionHost.boardsInReach = it
        BoardSessionHost.liveStateChanged?.invoke()
    }
    private val watch: WatchHandover = WatchHandover(context, HandlerScheduler(handler), object : WatchHandover.Connects {
        override fun startScan(boardId: String): Boolean {
            val bleId = bleIdOf(boardId)?.takeIf { watching && presence.canSeeNow(it) && !presence.isAnnounced(it) }
            if (bleId != null) presence.retry()
            return bleId != null
        }

        override fun connect(boardId: String, recordingIntent: StandaloneRecordingIntent) =
            selectAndConnect(boardId, recordingIntent, onRejected = ::reportTakeoverError)

        override fun holdChanged(boardId: String, held: Boolean) {
            dispatch(BoardConnectEvent.WatchHoldChanged(boardId, held))
            if (!held) CompanionPresence.refreshForSelectedBoard(context)
        }
    })
    private val presence: BoardPresenceScanner = BoardPresenceScanner(context, handler, ScanBudget.shared, object : BoardPresenceScanner.Listener {
        override fun onSeen(bleId: String, rssi: Int) {
            reach.seen(bleId, rssi)
            waitingBoard?.takeIf { it.bleId.equals(bleId, ignoreCase = true) }?.let(::waitingBoardNearby)
            watch.scanningBoardId?.takeIf { bleIdOf(it).equals(bleId, ignoreCase = true) }?.let(watch::boardNearby)
        }

        override fun onWithdrawn(bleId: String) = reach.withdrawn(bleId)

        override fun onBluetoothOff() {
            reach.radioLost()
            takeoverScanLost()
        }

        override fun onBlind() {
            reach.radioLost()
            waitingBoard?.takeUnless { isVirtualBoardId(it.bleId) }?.let(::waitingBoardNearby)
            takeoverScanLost()
        }
    })

    private val runningController: BoardSessionController?
        get() = BoardSessionHost.controller?.takeUnless { it.isStopping }

    @get:MainThread
    val state: BoardConnectState get() = arbiter.state

    @get:MainThread
    val connectPending: Boolean get() = arbiter.state is BoardConnectState.Resolving || pendingBegin != null

    init {
        onMain(watch::restore)
    }

    @AnyThread
    fun start(request: BoardStartRequest) = onMain {
        val token = arbiter.nextToken()
        requests[token] = request
        val enabled = request.origin != BoardConnectOrigin.Launch || launchAllowed
        dispatch(BoardConnectEvent.Start(token, request.origin, request.boardId, facts(request.boardId, enabled)))
        if (!request.origin.isAutomatic) watch.cancelTakeover()
    }

    @AnyThread
    fun selectAndConnect(
        boardId: String,
        recordingIntent: StandaloneRecordingIntent = StandaloneRecordingIntent.DEFAULT,
        onBegun: () -> Unit = {},
        onRejected: (BoardConnectError) -> Unit,
    ) {
        var ticket = 0L
        start(
            BoardStartRequest(
                BoardConnectOrigin.Rider,
                boardId,
                onLoading = { ticket = selection.nextTicket() },
                load = {
                    withStorageWrite("setting_save", message = "Could not select Board") {
                        selection.store(ticket, boardId)
                    }
                    WatchLastBatteryPusher.push(context)
                    WatchStandaloneConfigPusher.push(context)
                    CompanionPresence.refreshForSelectedBoard(context)
                    buildSessionConfig(context, boardId, BoardSessionLaunch.requestedDebugRecordingEnabled)
                        .copy(recordingIntent = recordingIntent)
                },
                onBegun = onBegun,
                onRejected = { code, message -> onRejected(BoardConnectError(code, message)) },
                onError = { _, message -> reportError(message) },
            ),
        )
    }

    /** @parity /modules/vescape-core/ios/connection/BoardConnects.swift `takeOverFromWatch` */
    @AnyThread
    fun takeOverFromWatch(boardId: String) = onMain {
        if (arbiter.state == BoardConnectState.Linking) {
            return@onMain watch.reportFailure(BoardConnectError.ProbeActive.message)
        }
        arbiter.state.connectedBoardId?.let {
            if (it != boardId) watch.reportFailure(PHONE_BUSY_TAKEOVER_MESSAGE)
            return@onMain
        }
        when (watch.takeOver(boardId)) {
            WatchTakeoverStart.STARTED -> dispatch(BoardConnectEvent.WatchTakeoverStarted)
            WatchTakeoverStart.RUNNING -> Unit
            WatchTakeoverStart.NOT_HELD -> selectAndConnect(boardId, onRejected = ::reportTakeoverError)
            WatchTakeoverStart.BUSY -> watch.reportFailure("Another Board is being taken over from the watch")
        }
    }

    @AnyThread
    fun watchStatus(nodeId: String, status: WatchSessionStatus, live: Boolean) = onMain {
        if (live) watch.received(nodeId, status) else watch.replayed(nodeId, status)
    }

    @AnyThread
    fun watchYielded(nodeId: String, reply: YieldedReply) = onMain { watch.replied(nodeId, reply) }

    @AnyThread
    fun launch() = start(
        BoardStartRequest(BoardConnectOrigin.Launch, load = ::loadSelectedBoard),
    )

    @AnyThread
    fun connectFromNotification() = start(
        BoardStartRequest(BoardConnectOrigin.Notification, load = ::loadSelectedBoard),
    )

    @AnyThread
    fun autoStart(address: String, onStarted: () -> Unit = {}) = onMain {
        var started = false
        fun startOnce(boardId: String?) {
            if (started) return
            started = true
            start(autoStartRequest(address, boardId))
            onStarted()
        }
        if (!watch.holdsAny) return@onMain startOnce(null)
        handler.postDelayed({ startOnce(null) }, HELD_BOARD_LOOKUP_MS)
        BoardSessionHost.appDataScope.launch {
            val boardId = try {
                companionBoardId(address)
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                Log.w(VESC_SESSION_TAG, "Board lookup before Auto start failed: ${error.message}")
                null
            }
            onMain { startOnce(boardId) }
        }
    }

    private fun autoStartRequest(address: String, boardId: String?) = BoardStartRequest(
        BoardConnectOrigin.AutoStart,
        boardId,
        load = { onBoardKnown ->
            val loadedBoardId = companionBoardId(address)
                ?: throw CodedException("NO_BOARD", "No Board matches the device that appeared", null)
            onBoardKnown(loadedBoardId)
            buildSessionConfig(context, loadedBoardId, recordingEnabled = false)
        },
    )

    private suspend fun companionBoardId(address: String): String? =
        companionBoardIdForAddress(AppDataRepository.get(context).getBoards(), address)

    @AnyThread
    fun startLinkSession(start: PendingStart) = onMain {
        val token = arbiter.nextToken()
        linkStarts[token] = start
        dispatch(BoardConnectEvent.StartLinkSession(token))
    }

    @AnyThread
    fun stop(byRider: Boolean, onStopped: () -> Unit = {}) = onMain {
        if (byRider) watch.takingOverBoardId?.let { ManualDisconnectAutoStartGate.suppress(context, it) }
        watch.cancelTakeover()
        dispatch(BoardConnectEvent.Stop(byRider))
        onStopped()
    }

    @AnyThread
    fun linkingChanged(active: Boolean) = onMain {
        dispatch(BoardConnectEvent.LinkingChanged(active))
        if (active) watch.cancelTakeover()
    }

    @AnyThread
    fun boardSelected(boardId: String?) = onMain {
        dispatch(BoardConnectEvent.BoardSelected(boardId))
        watch.boardSelected(boardId)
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
        watch.refresh()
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
    fun sessionConnected(token: Long) {
        dispatch(BoardConnectEvent.SessionConnected(token))
        val session = arbiter.state as? BoardConnectState.Session ?: return
        if (session.token == token && session.origin != BoardConnectOrigin.Replay) watch.phoneConnected(session.boardId)
    }

    @MainThread
    fun sessionLinkLost(token: Long) {
        handler.post {
            val session = arbiter.state.session?.takeIf { it.token == token } ?: return@post
            dispatch(BoardConnectEvent.SessionLinkLost(token, heldByWatch = watch.isHeld(session.boardId)))
        }
    }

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
        watch.connectingBoardId?.takeUnless(arbiter.state::connects)?.let(watch::phoneSessionEnded)
    }

    private fun bleIdOf(boardId: String): String? = linkedBoards.firstOrNull { it.boardId == boardId }?.bleId

    private fun takeoverScanLost() {
        val boardId = watch.scanningBoardId?.takeUnless { bleIdOf(it)?.let(::isVirtualBoardId) == true } ?: return
        watch.boardNearby(boardId)
    }

    private fun reportTakeoverError(error: BoardConnectError) {
        if (error != BoardConnectError.SessionEnded) watch.reportFailure(error.message)
    }

    private fun reportError(message: String) =
        SessionEventRouter.shared.dispatch("onError", mapOf("message" to message))

    private fun syncPresence() {
        val visible = BoardSessionHost.appVisible && !boardSetupOpen && arbiter.state.leavesRadioFree
        if (visible != watching) {
            watching = visible
            if (visible) readLinkedBoards() else setLinkedBoards(emptyList(), null)
        }
        val waiting = (arbiter.state as? BoardConnectState.Waiting)?.takeIf { visible }?.let { state ->
            requests[state.token]?.config?.deviceId?.let { WaitingBoard(state.token, it) }
        }
        val began = waiting != null && waiting != waitingBoard
        waitingBoard = waiting
        presence.watch(if (visible) linkedBoards.mapTo(LinkedHashSet()) { it.bleId } + setOfNotNull(waiting?.bleId) else emptySet())
        if (!began) return
        if (presence.isAnnounced(waiting.bleId)) waitingBoardNearby(waiting) else presence.retry()
    }

    private fun waitingBoardNearby(board: WaitingBoard) = dispatch(BoardConnectEvent.BoardNearby(board.token))

    private fun readLinkedBoards() {
        val read = ++linkedBoardsRead
        BoardSessionHost.appDataScope.launch {
            try {
                val repo = AppDataRepository.get(context)
                val boards = linkedBoardsOf(repo.getBoards())
                val selectedBoardId = repo.getTypedSettings().selectedBoardId
                onMain {
                    if (read != linkedBoardsRead || !watching) return@onMain
                    watch.selectionRead(selectedBoardId)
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
        linkedBoards = boards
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
        heldByWatch = boardId != null && watch.isHeld(boardId),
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

/** @parity /modules/vescape-core/ios/connection/BoardConnects.swift `linkedBoardsOf` */
private fun linkedBoardsOf(boards: List<Map<String, Any?>>): List<LinkedBoard> = boards.mapNotNull { board ->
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
