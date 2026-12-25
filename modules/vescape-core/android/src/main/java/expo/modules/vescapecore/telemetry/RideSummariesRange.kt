package expo.modules.vescapecore.telemetry

import app.vescape.core.recording.ChunkFormatException
import expo.modules.vescapecore.database.AppSettingEntity
import expo.modules.vescapecore.database.RideTrackPoint
import expo.modules.vescapecore.database.VescapeDao
import expo.modules.vescapecore.telemetry.sanitizers.FreeSpinCarry
import expo.modules.vescapecore.telemetry.sanitizers.FREE_SPIN_MAX_CARRY_GAP_MS
import expo.modules.vescapecore.telemetry.sanitizers.freeSpinSettles
import java.util.UUID
import org.json.JSONObject

/** @parity /modules/vescape-core/ios/telemetry/RideSummariesRange.swift `RIDE_SUMMARIES_DIRTY_RANGE_KEY` */
internal const val RIDE_SUMMARIES_DIRTY_RANGE_KEY = "${MAINTENANCE_JOB_KEY_PREFIX}rideSummaries.dirtyRange"

/** @parity /modules/vescape-core/ios/telemetry/RideSummariesRange.swift `RideSummariesDirtyRange` */
data class RideSummariesDirtyRange(val fromMs: Long, val toMs: Long, val token: String)

/** @parity /modules/vescape-core/ios/telemetry/RideSummariesRange.swift `RideSummariesWindow` */
data class RideSummariesWindow(val fromMs: Long, val toMs: Long)

/** @parity /modules/vescape-core/ios/telemetry/RideSummariesRange.swift `pendingRideSummariesRange` */
internal suspend fun VescapeDao.pendingRideSummariesRange(): RideSummariesDirtyRange? {
  val parts = getAppSetting(RIDE_SUMMARIES_DIRTY_RANGE_KEY)?.let { decodeSettingJson(it.valueJson) as? String }?.split('|') ?: return null
  if (parts.size != 3) return null
  return RideSummariesDirtyRange(parts[0].toLongOrNull() ?: return null, parts[1].toLongOrNull() ?: return null, parts[2])
}

/** @parity /modules/vescape-core/ios/telemetry/RideSummariesRange.swift `widenRideSummariesRange` */
internal suspend fun VescapeDao.widenRideSummariesRange(fromMs: Long, toMs: Long, nowMs: Long) {
  val pending = pendingRideSummariesRange()
  val from = minOf(fromMs, pending?.fromMs ?: fromMs)
  val to = maxOf(toMs, pending?.toMs ?: toMs)
  upsertAppSetting(AppSettingEntity(RIDE_SUMMARIES_DIRTY_RANGE_KEY, JSONObject.quote("$from|$to|${UUID.randomUUID()}"), nowMs))
}

/** @parity /modules/vescape-core/ios/telemetry/RideSummariesRange.swift `rideSummariesRangeWindows` */
internal suspend fun VescapeDao.rideSummariesRangeWindowsImpl(range: RideSummariesDirtyRange): List<RideSummariesWindow> {
  val windows = mutableListOf<RideSummariesWindow>()
  suspend fun cover(fromMs: Long, toMs: Long) {
    var from = fromMs
    while (from < toMs) {
      val next = listOfNotNull(firstFrameAtOrAfter(from), firstRideTrackAtOrAfter(from)).minOrNull() ?: return
      from = maxOf(from, telemetryMinuteStart(next))
      if (from >= toMs) return
      val to = minOf(rideSummariesChunkStart(from) + RIDE_SUMMARIES_CHUNK_MS, toMs)
      windows += RideSummariesWindow(from, to)
      from = to
    }
  }
  cover(range.fromMs, range.toMs)
  val tailToMs = freeSpinTailToMs(range.toMs)
  cover(range.toMs, tailToMs)
  for (minuteStartMs in firstPreciseFixMinutes(range.toMs)) {
    if (minuteStartMs >= tailToMs) windows += RideSummariesWindow(minuteStartMs, minuteStartMs + TELEMETRY_BUCKET_SIZE_MS)
  }
  return windows
}

/** @parity /modules/vescape-core/ios/telemetry/RideSummariesRange.swift `rebuildRideSummariesRangeStep` */
internal suspend fun VescapeDao.rebuildRideSummariesRangeStepImpl(
  window: RideSummariesWindow?,
  finishing: RideSummariesDirtyRange?,
  config: MetricSanitizerConfig,
  nowMs: Long,
): Boolean {
  if (window != null) rebuildWindow(window, config)
  if (finishing == null || pendingRideSummariesRange()?.token != finishing.token) return false
  deleteAppSettingRow(RIDE_SUMMARIES_DIRTY_RANGE_KEY)
  rewindWeatherBackfill(finishing.fromMs, nowMs)
  return true
}

private suspend fun VescapeDao.rebuildWindow(window: RideSummariesWindow, config: MetricSanitizerConfig) {
  val trackFromMs = rideSummariesChunkStart(window.fromMs)
  val rows = getFrames(window.fromMs, window.toMs - 1, null, Int.MAX_VALUE)
  val context = RideSummariesContext()
  context.previousTrack = lastPreciseRideTrackFix(trackFromMs)
  for (boardId in rows.mapTo(LinkedHashSet()) { it.boardId }) {
    val history = settledHistory(boardId, window.fromMs, rows.first { it.boardId == boardId }.capturedAtMs)
    context.latestStates[boardId] = history.lastOrNull() ?: continue
    val carry = sanitizeTelemetrySamples(history.map { it.point() }, config, FreeSpinCarry()).freeSpinCarry
    context.freeSpin = FreeSpinCarry(context.freeSpin.boards + carry.boards)
  }
  rebuildRideSummariesWindow(window.fromMs, window.toMs, trackFromMs, rows, context, config)
}

/** @parity /modules/vescape-core/ios/telemetry/RideSummariesRange.swift `settledHistory` */
internal suspend fun VescapeDao.settledHistory(boardId: String?, beforeMs: Long, firstAtMs: Long): List<RebuildState> {
  val pieces = ArrayList<List<RebuildState>>()
  var following: RebuildState? = null
  var toMs = beforeMs
  while (true) {
    val anchorMs = telemetryAnchorMs(toMs, boardId, false) ?: break
    val states = readableStates(boardId, anchorMs, toMs - 1) ?: break
    pieces += states
    val last = states.lastOrNull()
    if (following == null && last != null && firstAtMs - last.at > FREE_SPIN_MAX_CARRY_GAP_MS) break
    if ((states + listOfNotNull(following)).zipWithNext().any { (previous, next) -> freeSpinSettles(previous.point(), next.point()) }) break
    following = states.firstOrNull() ?: following
    toMs = anchorMs
  }
  return pieces.asReversed().flatten()
}

/** @parity /modules/vescape-core/ios/telemetry/RideSummariesRange.swift `freeSpinTailToMs` */
private suspend fun VescapeDao.freeSpinTailToMs(toMs: Long): Long {
  val boards = try {
    getFrames(toMs, toMs + FREE_SPIN_MAX_CARRY_GAP_MS - 1, null, Int.MAX_VALUE).mapTo(LinkedHashSet()) { it.boardId }
  } catch (_: ChunkFormatException) {
    return toMs
  }
  return boards.maxOfOrNull { freeSpinTailToMs(toMs, it) } ?: toMs
}

private suspend fun VescapeDao.freeSpinTailToMs(toMs: Long, boardId: String?): Long {
  var minuteStartMs = toMs
  var previous: RebuildState? = null
  while (true) {
    val minuteEndMs = minuteStartMs + TELEMETRY_BUCKET_SIZE_MS
    val states = readableStates(boardId, telemetryAnchorMs(minuteStartMs + 1, boardId, false) ?: minuteStartMs, minuteEndMs - 1)
      ?.filter { it.at >= minuteStartMs }
    if (states.isNullOrEmpty()) return minuteStartMs
    if ((listOfNotNull(previous) + states).zipWithNext().any { (from, to) -> freeSpinSettles(from.point(), to.point()) }) return minuteEndMs
    previous = states.last()
    minuteStartMs = minuteEndMs
  }
}

private suspend fun VescapeDao.readableStates(boardId: String?, fromMs: Long, toMs: Long): List<RebuildState>? {
  val frames = try {
    readTelemetryFramesImpl(fromMs, toMs, boardId, false, Long.MIN_VALUE, Long.MIN_VALUE, Int.MAX_VALUE)
  } catch (_: ChunkFormatException) {
    return null
  }
  var state: RebuildState? = null
  return frames.mapNotNull { frame -> RebuildState.apply(state, frame)?.also { state = it } }
}

/** @parity /modules/vescape-core/ios/telemetry/RideSummariesRange.swift `firstPreciseFixMinutes` */
private suspend fun VescapeDao.firstPreciseFixMinutes(fromMs: Long): List<Long> {
  val first = firstPreciseRideTrackFix(fromMs, Long.MAX_VALUE) ?: return emptyList()
  val toMs = rideSummariesChunkStart(first.fixAtMs) + RIDE_SUMMARIES_CHUNK_MS - 1
  return rideTrackPageImpl(first.fixAtMs, toMs, null, true, Long.MIN_VALUE, Long.MIN_VALUE, Int.MAX_VALUE)
    .filter { it.isPrecise() }.distinctBy { it.boardId }.map { telemetryMinuteStart(it.fixAtMs) }.distinct()
}

/** @parity /modules/vescape-core/ios/telemetry/RideSummariesRange.swift `lastPreciseRideTrackFix` */
private suspend fun VescapeDao.lastPreciseRideTrackFix(beforeMs: Long): RideTrackPoint? {
  var toMs = beforeMs
  while (true) {
    val minuteStartMs = telemetryMinuteStart(latestRideTrackAtBefore(toMs) ?: return null)
    rideTrackPageImpl(minuteStartMs, toMs - 1, null, true, Long.MIN_VALUE, Long.MIN_VALUE, Int.MAX_VALUE)
      .lastOrNull { it.isPrecise() }?.let { return it }
    toMs = minuteStartMs
  }
}
