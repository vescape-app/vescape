package expo.modules.vescapecore.telemetry

import app.vescape.core.faults.VescFaultOccurrence
import app.vescape.core.recording.ChunkFormatException
import app.vescape.core.standalone.StandaloneBoardWarning
import app.vescape.core.standalone.StandaloneFaultCapture
import app.vescape.core.standalone.StandaloneLastBattery
import app.vescape.core.standalone.StandaloneLastOdometer
import app.vescape.core.warnings.BoardWarningKind
import expo.modules.vescapecore.database.BoardWarningEntity
import expo.modules.vescapecore.database.VescapeDao
import expo.modules.vescapecore.faults.toEntity
import org.json.JSONException
import org.json.JSONObject

/** @parity /modules/vescape-core/ios/telemetry/ExternalBoardStatePersistence.swift `ExternalBoardState` */
internal class ExternalBoardState(
  val boardId: String,
  val faults: List<VescFaultOccurrence> = emptyList(),
  val captures: List<StandaloneFaultCapture> = emptyList(),
  val warnings: List<StandaloneBoardWarning> = emptyList(),
  val lastBattery: StandaloneLastBattery? = null,
  val lastOdometer: StandaloneLastOdometer? = null,
)

/** @parity /modules/vescape-core/ios/telemetry/ExternalBoardStatePersistence.swift `requireValid` */
internal fun ExternalBoardState.requireValid() {
  if (!isWireKey(boardId)) throw ChunkFormatException("invalid board id")
  if (faults.any { !isWireKey(it.id) || it.boardId != boardId }) throw ChunkFormatException("invalid fault")
  if (captures.any { !isWireKey(it.capture.occurrenceId) || it.capture.boardId != boardId }) {
    throw ChunkFormatException("invalid fault capture")
  }
  if (warnings.any { !isWireKey(it.kind) || !isWarningPayload(it.payloadJson) }) throw ChunkFormatException("invalid board warning")
  if (lastBattery?.let { it.percent.isFinite() && it.voltage?.isFinite() != false } == false) throw ChunkFormatException("invalid battery")
  if (lastOdometer?.let { it.meters.isFinite() && it.meters >= 0.0 } == false) throw ChunkFormatException("invalid odometer")
}

private fun isWarningPayload(payloadJson: String): Boolean = payloadJson.length <= MAX_MARKER_MESSAGE_LENGTH && try {
  JSONObject(payloadJson)
  true
} catch (_: JSONException) {
  false
}

/** @parity /modules/vescape-core/ios/telemetry/ExternalBoardStatePersistence.swift `mergeBoardState` */
internal suspend fun VescapeDao.mergeBoardState(state: ExternalBoardState, nowMs: Long): Boolean {
  if (state.faults.isNotEmpty() || state.captures.isNotEmpty()) ensureBoard(state.boardId)
  var changes = state.faults.count { upsertVescFault(it.toEntity()) }
  changes += state.captures.count { mergeCapture(it) }
  changes += closeOrphanFaults(state.boardId)
  if (getBoard(state.boardId)?.let { it.deletedAt == null } == true) {
    changes += state.warnings.count { mergeWarning(state.boardId, it) }
    if (state.lastBattery?.let { saveNewerLastBatteryImpl(state.boardId, it.percent, it.voltage, it.at, nowMs) } == true) changes++
    if (state.lastOdometer?.let { saveNewerLastOdometerImpl(state.boardId, it.meters, it.at, nowMs) } == true) changes++
  }
  return changes > 0
}

/** @parity /modules/vescape-core/ios/telemetry/ExternalBoardStatePersistence.swift `mergeCapture` */
private suspend fun VescapeDao.mergeCapture(item: StandaloneFaultCapture): Boolean {
  val occurrenceId = item.capture.occurrenceId
  if (getVescFaultCapture(occurrenceId) != null) return false
  val samples = item.samples.distinctBy { it.capturedAtMs }
  saveVescFaultCapture(item.capture.copy(sampleCount = samples.size).toEntity(), samples.map { it.toEntity(occurrenceId) })
  return true
}

/** @parity /modules/vescape-core/ios/telemetry/ExternalBoardStatePersistence.swift `closeOrphanFaults` */
private suspend fun VescapeDao.closeOrphanFaults(boardId: String): Int = getOpenVescFaults(boardId).count { fault ->
  val normalAtMs = firstSampleAfter(boardId, fault.lastObservedAtMs)
  normalAtMs != null && updateVescFaultLifecycle(fault.id, fault.lastObservedAtMs, normalAtMs) > 0
}

private suspend fun VescapeDao.firstSampleAfter(boardId: String, afterMs: Long): Long? = try {
  readTelemetryFramesImpl(afterMs + 1, Long.MAX_VALUE, boardId, false, Long.MIN_VALUE, Long.MIN_VALUE, 1).firstOrNull()?.capturedAtMs
} catch (_: ChunkFormatException) {
  null
}

/** @parity /modules/vescape-core/ios/telemetry/ExternalBoardStatePersistence.swift `mergeWarning` */
private suspend fun VescapeDao.mergeWarning(boardId: String, incoming: StandaloneBoardWarning): Boolean {
  if (incoming.kind != BoardWarningKind.CELL_SPREAD.wire) return false
  val clearedAtMs = getBoardWarningClearance(boardId, incoming.kind)
  if (clearedAtMs != null && incoming.lastDetectedAtMs <= clearedAtMs) return false
  val stored = getBoardWarning(boardId, incoming.kind)
  val newer = stored == null || incoming.lastDetectedAtMs > stored.lastDetectedAt
  val merged = BoardWarningEntity(
    boardId = boardId,
    kind = incoming.kind,
    severity = if (newer) incoming.severity.wire else stored.severity,
    firstDetectedAt = minOf(incoming.firstDetectedAtMs, stored?.firstDetectedAt ?: incoming.firstDetectedAtMs),
    lastDetectedAt = maxOf(incoming.lastDetectedAtMs, stored?.lastDetectedAt ?: incoming.lastDetectedAtMs),
    payloadJson = if (newer) incoming.payloadJson else stored.payloadJson,
  )
  if (merged == stored) return false
  upsertBoardWarning(merged)
  return true
}
