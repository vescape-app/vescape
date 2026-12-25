package expo.modules.vescapecore.service

import android.content.Context
import android.os.SystemClock
import androidx.annotation.MainThread
import app.vescape.core.runtime.Scheduler
import app.vescape.core.standalone.StandaloneMessageCodec
import app.vescape.core.standalone.StandaloneRecordingIntent
import app.vescape.core.standalone.StandaloneWirePaths
import app.vescape.core.standalone.TakeoverComplete
import app.vescape.core.standalone.WatchHold
import app.vescape.core.standalone.WatchSession
import app.vescape.core.standalone.WatchSessionStatus
import app.vescape.core.standalone.WatchTakeover
import app.vescape.core.standalone.WatchTakeoverHost
import app.vescape.core.standalone.WatchTakeoverStart
import app.vescape.core.standalone.YieldRequest
import app.vescape.core.standalone.YieldedReply
import expo.modules.vescapecore.faults.VescFaultCoordinator
import expo.modules.vescapecore.notices.RideNoticeContent
import expo.modules.vescapecore.notices.RideNoticeSeverity
import expo.modules.vescapecore.notices.RideNotices
import expo.modules.vescapecore.recording.RecordingStorageFailure
import expo.modules.vescapecore.telemetry.AppDataRepository
import expo.modules.vescapecore.watch.WatchSessionMessages
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** @parity /modules/vescape-core/ios/connection/WatchHandover.swift `watchUnansweredMessage` */
internal const val WATCH_UNANSWERED_MESSAGE = "The watch did not answer. Disconnect on the watch, then connect here."

/** @parity /modules/vescape-core/ios/connection/WatchHandover.swift `watchTakeoverNoticeKey` */
internal const val WATCH_TAKEOVER_NOTICE_KEY = "watch-takeover"

private const val FAILURE_NOTICE_MS = 20_000L

/** @parity /modules/vescape-core/ios/connection/WatchHandover.swift */
@MainThread
internal class WatchHandover(
    private val context: Context,
    scheduler: Scheduler,
    private val connects: Connects,
) : WatchTakeoverHost {
    @MainThread
    interface Connects {
        fun startScan(boardId: String): Boolean
        fun connect(boardId: String, recordingIntent: StandaloneRecordingIntent)
        fun holdChanged(boardId: String, held: Boolean)
    }

    private val store = WatchHoldStore(context)
    private val takeover = WatchTakeover(
        scheduler,
        SystemClock::elapsedRealtime,
        { UUID.randomUUID().toString() },
        this,
    )

    val scanningBoardId: String? get() = takeover.scanningBoardId
    val connectingBoardId: String? get() = takeover.connectingBoardId
    val takingOverBoardId: String? get() = takeover.session?.takeIf { it.takingOver }?.boardId

    val holdsAny: Boolean get() = takeover.session != null

    fun restore() = takeover.restore(store.read())

    fun refresh() = takeover.refresh()

    fun isHeld(boardId: String): Boolean = takeover.isHeld(boardId)

    fun received(nodeId: String, status: WatchSessionStatus) = takeover.received(nodeId, status)

    fun replayed(nodeId: String, status: WatchSessionStatus) = takeover.replayed(nodeId, status)

    fun replied(nodeId: String, reply: YieldedReply) = takeover.replied(nodeId, reply, System.currentTimeMillis())

    fun takeOver(boardId: String): WatchTakeoverStart {
        RideNotices.clear(WATCH_TAKEOVER_NOTICE_KEY)
        return takeover.takeOver(boardId)
    }

    fun reportFailure(message: String) {
        val nowMs = System.currentTimeMillis()
        RideNotices.post(
            WATCH_TAKEOVER_NOTICE_KEY,
            RideNoticeContent(
                severity = RideNoticeSeverity.WARNING,
                title = "Watch takeover failed",
                details = message,
                postedAt = nowMs,
                expiresAt = nowMs + FAILURE_NOTICE_MS,
            ),
            revision = nowMs.toString(),
        )
    }

    fun boardNearby(boardId: String) = takeover.boardNearby(boardId)

    fun phoneConnected(boardId: String) = takeover.phoneConnected(boardId)

    fun phoneSessionEnded(boardId: String) = takeover.phoneSessionEnded(boardId)

    fun cancelTakeover() {
        takeover.cancel()
    }

    fun selectionRead(boardId: String?) {
        takeover.selectedBoardId = boardId
    }

    fun boardSelected(boardId: String?) {
        if (takingOverBoardId != boardId) takeover.cancel()
        selectionRead(boardId)
    }

    override fun isLinked(boardId: String): Boolean =
        BoardSessionHost.controller?.let { it.replayPlayback == null && it.linkedBoardId == boardId } == true

    override fun requestStatus(sourceId: String) =
        WatchSessionMessages.send(context, sourceId, StandaloneWirePaths.SESSION_PATH, ByteArray(0))

    override fun sendYield(sourceId: String, request: YieldRequest) =
        WatchSessionMessages.send(
            context,
            sourceId,
            StandaloneWirePaths.YIELD_PATH,
            StandaloneMessageCodec.encodeYieldRequest(request),
        ) { takeover.yieldNotSent(request.requestId) }

    override fun sendComplete(sourceId: String, message: TakeoverComplete) =
        WatchSessionMessages.send(
            context,
            sourceId,
            StandaloneWirePaths.TAKEOVER_COMPLETE_PATH,
            StandaloneMessageCodec.encodeTakeoverComplete(message),
        )

    override fun adopt(boardId: String, reply: YieldedReply, onAdopted: () -> Unit) {
        BoardSessionHost.appDataScope.launch(BoardSessionHost.warningWriteDispatcher) {
            val repo = AppDataRepository.get(context)
            reply.openFault?.takeIf { it.boardId == boardId }?.let { fault ->
                storing("watch_takeover_fault") {
                    val coordinator = VescFaultCoordinator.get(context)
                    coordinator.collectionEnabled = repo.getTypedSettings().vescFaultCollectionEnabled
                    coordinator.adopt(fault)
                }
            }
            reply.lastBattery?.let { battery ->
                storing("watch_takeover_battery") {
                    repo.updateLastBattery(boardId, battery.percent, battery.voltage, battery.at)
                }
            }
            reply.lastOdometer?.let { odometer ->
                storing("watch_takeover_odometer") { repo.updateLastOdometer(boardId, odometer.meters, odometer.at) }
            }
            BoardSessionHost.onMain(onAdopted)
        }
    }

    override fun startScan(boardId: String): Boolean = connects.startScan(boardId)

    override fun connect(boardId: String, recordingIntent: StandaloneRecordingIntent) =
        connects.connect(boardId, recordingIntent)

    override fun unanswered(boardId: String) = reportFailure(WATCH_UNANSWERED_MESSAGE)

    override fun holdChanged(boardId: String, held: Boolean) = connects.holdChanged(boardId, held)

    override fun holdsStored(holds: List<WatchHold>) = store.write(holds)

    override fun sessionChanged(session: WatchSession?) {
        BoardSessionHost.watchSession = session
        BoardSessionHost.liveStateChanged?.invoke()
    }

    private suspend fun storing(operation: String, write: suspend () -> Unit) {
        try {
            write()
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            RecordingStorageFailure.report(operation, "write_failed", error)
        }
    }
}
