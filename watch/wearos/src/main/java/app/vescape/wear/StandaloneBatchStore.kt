package app.vescape.wear

import android.content.Context
import androidx.annotation.MainThread
import androidx.annotation.WorkerThread
import androidx.compose.runtime.mutableStateOf
import app.vescape.core.recording.ChunkFormatException
import app.vescape.core.recording.RideTrackChunkCodec
import app.vescape.core.recording.RideTrackFix
import app.vescape.core.standalone.BatchAck
import app.vescape.core.standalone.BatchAckStatus
import app.vescape.core.standalone.StandaloneRideBatch
import app.vescape.core.standalone.StandaloneRideBatchCodec
import app.vescape.core.standalone.StandaloneWireException
import app.vescape.core.standalone.floorMinuteStartMs
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException
import java.nio.charset.StandardCharsets
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

internal const val STANDALONE_QUEUE_CAP_BYTES = 50L * 1024L * 1024L
internal const val STANDALONE_QUEUE_WARN_BYTES = 40L * 1024L * 1024L
private const val BATCH_SUFFIX = ".json"
private const val TMP_SUFFIX = ".tmp"
private const val MAX_CARRYOVER_MINUTES_PER_BOARD = 2

internal enum class StandaloneStorageLevel {
    NORMAL,
    NEAR_FULL,
    FULL,
}

internal enum class QueuedBatchState(val wire: String) {
    PENDING("pending"),
    STAGED("staged"),
    BLOCKED("blocked"),
    REJECTED("rejected"),
    ;

    companion object {
        fun fromWire(value: String): QueuedBatchState? = entries.firstOrNull { it.wire == value }
    }
}

internal data class QueuedBatchRecord(
    val batchId: String,
    val boardId: String,
    val createdAtMs: Long,
    val sizeBytes: Long,
    val state: QueuedBatchState,
    val reason: String? = null,
    val lastAttemptAtMs: Long? = null,
    val lastAckAtMs: Long? = null,
    val attempts: Int = 0,
)

internal data class StandaloneQueueSnapshot(
    val usedBytes: Long = 0L,
    val capBytes: Long = STANDALONE_QUEUE_CAP_BYTES,
    val warnBytes: Long = STANDALONE_QUEUE_WARN_BYTES,
    val storageLevel: StandaloneStorageLevel = StandaloneStorageLevel.NORMAL,
    val records: List<QueuedBatchRecord> = emptyList(),
    val corruptCount: Int = 0,
) {
    val pendingCount: Int get() = records.count { it.state == QueuedBatchState.PENDING }
    val stagedCount: Int get() = records.count { it.state == QueuedBatchState.STAGED }
    val attentionRecords: List<QueuedBatchRecord>
        get() = records.filter { it.state == QueuedBatchState.BLOCKED || it.state == QueuedBatchState.REJECTED }
}

internal sealed interface PartialWriteResult {
    data class Written(val storageLevel: StandaloneStorageLevel) : PartialWriteResult
    data object CapReached : PartialWriteResult
    data class Failed(val error: IOException) : PartialWriteResult
}

internal data class PartialRecoveryResult(
    val recovered: Int,
    val corrupt: Int,
)

internal fun StandaloneRideBatch.hasContent(): Boolean =
    telemetryChunks.isNotEmpty() ||
        rideTrackChunks.isNotEmpty() ||
        markers.isNotEmpty() ||
        faultOccurrences.isNotEmpty() ||
        faultCaptures.isNotEmpty() ||
        boardWarnings.isNotEmpty() ||
        lastBattery != null ||
        lastOdometer != null

/**
 * TODO(watchOS parity): watchOS offline batch storage arrives with #843.
 */
internal class StandaloneBatchStore(
    private val rootDir: File,
    private val nowMs: () -> Long = System::currentTimeMillis,
    private val onDiagnostic: (String, Boolean) -> Unit = { _, _ -> },
    val capBytes: Long = STANDALONE_QUEUE_CAP_BYTES,
    val warnBytes: Long = STANDALONE_QUEUE_WARN_BYTES,
) {
    private val lock = Any()
    private val partialsDir = File(rootDir, "partials")
    private val queueDir = File(rootDir, "queue")
    private val indexFile = File(rootDir, "queue-index.json")
    private val carryoverFile = File(rootDir, "fix-carryover.json")
    private var corruptCount = 0

    @WorkerThread
    fun snapshot(): StandaloneQueueSnapshot = synchronized(lock) { snapshotLocked(loadIndexLocked()) }

    @WorkerThread
    fun writePartial(batch: StandaloneRideBatch): PartialWriteResult = synchronized(lock) {
        val bytes = StandaloneRideBatchCodec.encode(batch)
        val target = partialFile(batch.batchId)
        val currentSize = if (target.exists()) target.length() else 0L
        val projected = totalUsedBytesLocked() - currentSize + bytes.size.toLong()
        if (projected > capBytes) return PartialWriteResult.CapReached
        try {
            writeAtomic(target, bytes)
            PartialWriteResult.Written(storageLevelFor(projected))
        } catch (error: IOException) {
            onDiagnostic("partial write failed: ${error.message}", true)
            PartialWriteResult.Failed(error)
        }
    }

    @WorkerThread
    fun deletePartial(batchId: String) = synchronized(lock) {
        val file = partialFile(batchId)
        if (file.exists() && !file.delete()) {
            onDiagnostic("partial delete failed: ${file.name}", true)
        }
    }

    @WorkerThread
    fun sealBatch(
        batch: StandaloneRideBatch,
        deletePartialId: String? = null,
        carryoverPhoneMinuteMs: Long? = null,
        carryoverPhoneFixes: List<RideTrackFix> = emptyList(),
        bypassCapCheck: Boolean = false,
    ): QueuedBatchRecord? = synchronized(lock) {
        if (!batch.hasContent()) {
            deletePartialId?.let { deletePartialLocked(it) }
            return null
        }
        val bytes = StandaloneRideBatchCodec.encode(batch)
        val target = queueFile(batch.batchId)
        val existingQueueBytes = if (target.exists()) target.length() else 0L
        val replacingPartialBytes = deletePartialId?.let { partialFile(it).takeIf(File::exists)?.length() } ?: 0L
        val projected = totalUsedBytesLocked() - existingQueueBytes - replacingPartialBytes + bytes.size.toLong()
        if (!bypassCapCheck && projected > capBytes) {
            onDiagnostic("ride storage full, batch ${batch.batchId.take(8)} not sealed", true)
            return null
        }
        try {
            writeAtomic(target, bytes)
        } catch (error: IOException) {
            onDiagnostic("batch seal failed: ${error.message}", true)
            return null
        }
        if (carryoverPhoneMinuteMs != null && carryoverPhoneFixes.isNotEmpty()) {
            recordCarryoverLocked(batch.boardId, carryoverPhoneMinuteMs, carryoverPhoneFixes)
        }
        val records = loadIndexLocked().toMutableList()
        records.removeAll { it.batchId == batch.batchId }
        val record = QueuedBatchRecord(
            batchId = batch.batchId,
            boardId = batch.boardId,
            createdAtMs = nowMs(),
            sizeBytes = bytes.size.toLong(),
            state = QueuedBatchState.PENDING,
        )
        records.add(record)
        saveIndexLocked(records)
        deletePartialId?.let { deletePartialLocked(it) }
        record
    }

    @WorkerThread
    fun recoverPartials(activePartialIds: Set<String> = emptySet()): PartialRecoveryResult = synchronized(lock) {
        cleanTempFilesLocked(partialsDir)
        cleanTempFilesLocked(queueDir)
        val records = reconcileQueueIndexLocked().toMutableList()
        val queuedIds = records.mapTo(HashSet()) { it.batchId }
        var recovered = 0
        var corrupt = 0
        val files = partialsDir.listFiles().orEmpty()
            .filter { it.isFile && it.name.endsWith(BATCH_SUFFIX) }
            .sortedBy { it.lastModified() }
        for (file in files) {
            val id = file.name.removeSuffix(BATCH_SUFFIX)
            if (id in activePartialIds) continue
            if (id in queuedIds) {
                deleteFileLocked(file, "stale partial")
                continue
            }
            val batch = try {
                StandaloneRideBatchCodec.decode(file.readBytes())
            } catch (error: Exception) {
                if (error !is StandaloneWireException && error !is IOException) throw error
                corrupt += 1
                corruptCount += 1
                deleteFileLocked(file, "corrupt partial")
                onDiagnostic("corrupt partial ${id.take(8)} discarded: ${error.message}", true)
                continue
            }
            if (!batch.hasContent()) {
                deleteFileLocked(file, "empty partial")
                continue
            }
            val lastPhoneMinuteFixes = extractLastPhoneMinuteFixes(batch)
            val sealed = sealBatch(
                batch = batch,
                deletePartialId = id,
                carryoverPhoneMinuteMs = lastPhoneMinuteFixes?.first,
                carryoverPhoneFixes = lastPhoneMinuteFixes?.second.orEmpty(),
                bypassCapCheck = true,
            )
            if (sealed != null) {
                queuedIds.add(sealed.batchId)
                recovered += 1
                onDiagnostic("recovered partial ride ${sealed.batchId.take(8)}", false)
            }
        }
        PartialRecoveryResult(recovered = recovered, corrupt = corrupt)
    }

    @WorkerThread
    fun carryoverFixesFor(boardId: String, phoneMinuteStartMs: Long, sessionClockOffsetMs: Long): List<RideTrackFix> =
        synchronized(lock) {
            val all = loadCarryoverLocked()
            val minuteFixes = all[boardId]?.get(phoneMinuteStartMs).orEmpty()
            minuteFixes.mapNotNull { phoneFix ->
                val rawFixAtMs = phoneFix.fixAtMs - sessionClockOffsetMs
                if (rawFixAtMs < 0L) null else phoneFix.copy(fixAtMs = rawFixAtMs)
            }
        }

    @WorkerThread
    fun applyAck(ack: BatchAck): StandaloneQueueSnapshot = synchronized(lock) {
        val records = loadIndexLocked().toMutableList()
        val index = records.indexOfFirst { it.batchId == ack.batchId }
        if (index < 0) return snapshotLocked(records)
        val current = records[index]
        when (ack.status) {
            BatchAckStatus.COMMITTED -> {
                deleteFileLocked(queueFile(ack.batchId), "committed batch")
                records.removeAt(index)
                onDiagnostic("synced batch ${ack.batchId.take(8)}", false)
            }
            BatchAckStatus.FENCED -> {
                deleteFileLocked(queueFile(ack.batchId), "fenced batch")
                records.removeAt(index)
                onDiagnostic("batch ${ack.batchId.take(8)} fenced by phone reset/restore, discarded", true)
            }
            BatchAckStatus.STAGED -> {
                records[index] = current.copy(
                    state = QueuedBatchState.STAGED,
                    reason = ack.reason,
                    lastAckAtMs = nowMs(),
                )
                onDiagnostic("batch ${ack.batchId.take(8)} staged on phone", false)
            }
            BatchAckStatus.BLOCKED -> {
                val reason = ack.reason ?: "Blocked by phone"
                records[index] = current.copy(
                    state = QueuedBatchState.BLOCKED,
                    reason = reason,
                    lastAckAtMs = nowMs(),
                )
                onDiagnostic("batch ${ack.batchId.take(8)} blocked: $reason", true)
            }
            BatchAckStatus.REJECTED -> {
                val reason = ack.reason ?: "Rejected by phone"
                records[index] = current.copy(
                    state = QueuedBatchState.REJECTED,
                    reason = reason,
                    lastAckAtMs = nowMs(),
                )
                onDiagnostic("batch ${ack.batchId.take(8)} rejected: $reason", true)
            }
        }
        saveIndexLocked(records)
        snapshotLocked(records)
    }

    @WorkerThread
    fun retryBatch(batchId: String): StandaloneQueueSnapshot = synchronized(lock) {
        val records = loadIndexLocked().toMutableList()
        val index = records.indexOfFirst { it.batchId == batchId }
        if (index >= 0) {
            val current = records[index]
            records[index] = current.copy(
                state = QueuedBatchState.PENDING,
                reason = null,
                lastAttemptAtMs = null,
                attempts = 0,
            )
            saveIndexLocked(records)
            onDiagnostic("retrying batch ${batchId.take(8)}", false)
        }
        snapshotLocked(records)
    }

    @WorkerThread
    fun discardBatch(batchId: String): StandaloneQueueSnapshot = synchronized(lock) {
        val records = loadIndexLocked().toMutableList()
        val removed = records.removeAll { it.batchId == batchId }
        deleteFileLocked(queueFile(batchId), "discarded batch")
        if (removed) {
            saveIndexLocked(records)
            onDiagnostic("discarded batch ${batchId.take(8)}", true)
        }
        snapshotLocked(records)
    }

    @WorkerThread
    fun pendingBatches(): List<QueuedBatchRecord> = synchronized(lock) {
        loadIndexLocked().filter { it.state == QueuedBatchState.PENDING }.sortedBy { it.createdAtMs }
    }

    @WorkerThread
    fun recordAttempt(batchId: String) = synchronized(lock) {
        val records = loadIndexLocked().toMutableList()
        val index = records.indexOfFirst { it.batchId == batchId }
        if (index >= 0) {
            val current = records[index]
            records[index] = current.copy(
                lastAttemptAtMs = nowMs(),
                attempts = current.attempts + 1,
            )
            saveIndexLocked(records)
        }
    }

    @WorkerThread
    fun markLocalCorrupt(batchId: String, reason: String): StandaloneQueueSnapshot = synchronized(lock) {
        val records = loadIndexLocked().toMutableList()
        val index = records.indexOfFirst { it.batchId == batchId }
        if (index >= 0) {
            records[index] = records[index].copy(
                state = QueuedBatchState.REJECTED,
                reason = reason,
                lastAckAtMs = nowMs(),
            )
            saveIndexLocked(records)
            onDiagnostic("batch ${batchId.take(8)} unreadable: $reason", true)
        }
        snapshotLocked(records)
    }

    @WorkerThread
    fun batchFile(batchId: String): File = queueFile(batchId)

    private fun partialFile(batchId: String): File = File(partialsDir, "$batchId$BATCH_SUFFIX")

    private fun queueFile(batchId: String): File = File(queueDir, "$batchId$BATCH_SUFFIX")

    private fun deletePartialLocked(batchId: String) = deleteFileLocked(partialFile(batchId), "partial")

    private fun deleteFileLocked(file: File, label: String) {
        if (file.exists() && !file.delete()) {
            onDiagnostic("$label delete failed: ${file.name}", true)
        }
    }

    private fun cleanTempFilesLocked(dir: File) {
        dir.listFiles().orEmpty()
            .filter { it.isFile && it.name.endsWith(TMP_SUFFIX) }
            .forEach { deleteFileLocked(it, "temp file") }
    }

    private fun totalUsedBytesLocked(): Long {
        val queued = queueDir.listFiles().orEmpty().filter { it.isFile && it.name.endsWith(BATCH_SUFFIX) }.sumOf { it.length() }
        val partials = partialsDir.listFiles().orEmpty().filter { it.isFile && it.name.endsWith(BATCH_SUFFIX) }.sumOf { it.length() }
        return queued + partials
    }

    private fun storageLevelFor(bytes: Long): StandaloneStorageLevel = when {
        bytes >= capBytes -> StandaloneStorageLevel.FULL
        bytes >= warnBytes -> StandaloneStorageLevel.NEAR_FULL
        else -> StandaloneStorageLevel.NORMAL
    }

    private fun snapshotLocked(records: List<QueuedBatchRecord>): StandaloneQueueSnapshot {
        val used = totalUsedBytesLocked()
        return StandaloneQueueSnapshot(
            usedBytes = used,
            capBytes = capBytes,
            warnBytes = warnBytes,
            storageLevel = storageLevelFor(used),
            records = records,
            corruptCount = corruptCount,
        )
    }

    private fun reconcileQueueIndexLocked(): List<QueuedBatchRecord> {
        val indexed = loadIndexLocked().associateBy { it.batchId }.toMutableMap()
        val files = queueDir.listFiles().orEmpty()
            .filter { it.isFile && it.name.endsWith(BATCH_SUFFIX) }
            .sortedBy { it.lastModified() }
        val existingIds = HashSet<String>()
        var changed = false
        for (file in files) {
            val id = file.name.removeSuffix(BATCH_SUFFIX)
            existingIds.add(id)
            if (indexed.containsKey(id)) continue
            changed = true
            val decoded = try {
                StandaloneRideBatchCodec.decode(file.readBytes())
            } catch (error: Exception) {
                if (error !is StandaloneWireException && error !is IOException) throw error
                corruptCount += 1
                onDiagnostic("corrupt queued batch ${id.take(8)}: ${error.message}", true)
                indexed[id] = QueuedBatchRecord(
                    batchId = id,
                    boardId = "unknown",
                    createdAtMs = file.lastModified().takeIf { it > 0L } ?: nowMs(),
                    sizeBytes = file.length(),
                    state = QueuedBatchState.REJECTED,
                    reason = "Local batch file corrupt",
                )
                continue
            }
            indexed[decoded.batchId] = QueuedBatchRecord(
                batchId = decoded.batchId,
                boardId = decoded.boardId,
                createdAtMs = file.lastModified().takeIf { it > 0L } ?: nowMs(),
                sizeBytes = file.length(),
                state = QueuedBatchState.PENDING,
            )
        }
        val missingIds = indexed.keys.filter { it !in existingIds }
        for (missing in missingIds) {
            val current = indexed[missing] ?: continue
            if (current.state != QueuedBatchState.REJECTED || current.reason != "Local batch file missing") {
                indexed[missing] = current.copy(
                    state = QueuedBatchState.REJECTED,
                    reason = "Local batch file missing",
                )
                changed = true
                onDiagnostic("queued batch ${missing.take(8)} missing file", true)
            }
        }
        val list = indexed.values.sortedBy { it.createdAtMs }
        if (changed) saveIndexLocked(list)
        return list
    }

    private fun loadIndexLocked(): List<QueuedBatchRecord> {
        val bytes = try {
            indexFile.readBytes()
        } catch (_: FileNotFoundException) {
            // intentional-suppression: first run before any sealed batch has no queue index file
            return emptyList()
        } catch (error: IOException) {
            onDiagnostic("queue index read failed: ${error.message}", true)
            return emptyList()
        }
        val array = try {
            JSONArray(String(bytes, StandardCharsets.UTF_8))
        } catch (error: JSONException) {
            onDiagnostic("queue index corrupt, rebuilding: ${error.message}", true)
            return emptyList()
        }
        val records = ArrayList<QueuedBatchRecord>(array.length())
        for (i in 0 until array.length()) {
            val obj = array.optJSONObject(i) ?: continue
            val batchId = obj.optString("batchId", "").takeIf { it.isNotBlank() } ?: continue
            val boardId = obj.optString("boardId", "unknown")
            val state = QueuedBatchState.fromWire(obj.optString("state", "")) ?: QueuedBatchState.PENDING
            records.add(
                QueuedBatchRecord(
                    batchId = batchId,
                    boardId = boardId,
                    createdAtMs = obj.optLong("createdAtMs", 0L),
                    sizeBytes = obj.optLong("sizeBytes", 0L),
                    state = state,
                    reason = obj.optString("reason", "").takeIf { it.isNotEmpty() },
                    lastAttemptAtMs = if (obj.has("lastAttemptAtMs") && !obj.isNull("lastAttemptAtMs")) {
                        obj.optLong("lastAttemptAtMs")
                    } else null,
                    lastAckAtMs = if (obj.has("lastAckAtMs") && !obj.isNull("lastAckAtMs")) {
                        obj.optLong("lastAckAtMs")
                    } else null,
                    attempts = obj.optInt("attempts", 0),
                ),
            )
        }
        return records
    }

    private fun saveIndexLocked(records: List<QueuedBatchRecord>) {
        val array = JSONArray()
        for (record in records) {
            array.put(
                JSONObject().apply {
                    put("batchId", record.batchId)
                    put("boardId", record.boardId)
                    put("createdAtMs", record.createdAtMs)
                    put("sizeBytes", record.sizeBytes)
                    put("state", record.state.wire)
                    record.reason?.let { put("reason", it) }
                    record.lastAttemptAtMs?.let { put("lastAttemptAtMs", it) }
                    record.lastAckAtMs?.let { put("lastAckAtMs", it) }
                    put("attempts", record.attempts)
                },
            )
        }
        try {
            writeAtomic(indexFile, array.toString().toByteArray(StandardCharsets.UTF_8))
        } catch (error: IOException) {
            onDiagnostic("queue index write failed: ${error.message}", true)
        }
    }

    private fun extractLastPhoneMinuteFixes(batch: StandaloneRideBatch): Pair<Long, List<RideTrackFix>>? {
        if (batch.rideTrackChunks.isEmpty()) return null
        val byPhoneMinute = LinkedHashMap<Long, MutableList<RideTrackFix>>()
        for (chunk in batch.rideTrackChunks) {
            val decoded = try {
                RideTrackChunkCodec.decode(chunk.payload)
            } catch (_: ChunkFormatException) {
                continue
            }
            for (fix in decoded) {
                val shifted = fix.copy(fixAtMs = fix.fixAtMs + batch.clockOffsetMs)
                val phoneMinute = floorMinuteStartMs(shifted.fixAtMs)
                byPhoneMinute.getOrPut(phoneMinute) { mutableListOf() }.add(shifted)
            }
        }
        val maxMinute = byPhoneMinute.keys.maxOrNull() ?: return null
        val fixes = byPhoneMinute.getValue(maxMinute)
            .distinctBy { it.fixAtMs }
            .sortedBy { it.fixAtMs }
        return maxMinute to fixes
    }

    private fun recordCarryoverLocked(boardId: String, phoneMinuteStartMs: Long, phoneFixes: List<RideTrackFix>) {
        val all = loadCarryoverLocked()
        val boardMap = all.getOrPut(boardId) { LinkedHashMap() }
        val merged = (boardMap[phoneMinuteStartMs].orEmpty() + phoneFixes)
            .distinctBy { it.fixAtMs }
            .sortedBy { it.fixAtMs }
        boardMap[phoneMinuteStartMs] = merged
        val trimmed = boardMap.entries
            .sortedBy { it.key }
            .takeLast(MAX_CARRYOVER_MINUTES_PER_BOARD)
            .associateTo(LinkedHashMap()) { it.key to it.value }
        all[boardId] = trimmed
        saveCarryoverLocked(all)
    }

    private fun loadCarryoverLocked(): MutableMap<String, MutableMap<Long, List<RideTrackFix>>> {
        val result = LinkedHashMap<String, MutableMap<Long, List<RideTrackFix>>>()
        val bytes = try {
            carryoverFile.readBytes()
        } catch (_: FileNotFoundException) {
            // intentional-suppression: first seal before any GPS carryover has no carryover file
            return result
        } catch (error: IOException) {
            onDiagnostic("fix carryover read failed: ${error.message}", true)
            return result
        }
        val root = try {
            JSONObject(String(bytes, StandardCharsets.UTF_8))
        } catch (error: JSONException) {
            onDiagnostic("fix carryover corrupt: ${error.message}", true)
            return result
        }
        val boards = root.optJSONObject("boards") ?: return result
        val boardKeys = boards.keys()
        while (boardKeys.hasNext()) {
            val boardId = boardKeys.next()
            val minutesArray = boards.optJSONArray(boardId) ?: continue
            val minuteMap = LinkedHashMap<Long, List<RideTrackFix>>()
            for (i in 0 until minutesArray.length()) {
                val entry = minutesArray.optJSONObject(i) ?: continue
                val minuteMs = entry.optLong("phoneMinuteStartMs", -1L)
                if (minuteMs < 0L) continue
                val fixesArray = entry.optJSONArray("fixes") ?: continue
                val fixes = ArrayList<RideTrackFix>(fixesArray.length())
                for (j in 0 until fixesArray.length()) {
                    val f = fixesArray.optJSONObject(j) ?: continue
                    fixes.add(
                        RideTrackFix(
                            fixAtMs = f.getLong("fixAtMs"),
                            latitudeE7 = f.getInt("latitudeE7"),
                            longitudeE7 = f.getInt("longitudeE7"),
                            accuracyCm = if (f.has("accuracyCm") && !f.isNull("accuracyCm")) f.getInt("accuracyCm") else null,
                            gpsSpeedCentiMps = if (f.has("gpsSpeedCentiMps") && !f.isNull("gpsSpeedCentiMps")) f.getInt("gpsSpeedCentiMps") else null,
                            bearingCentiDeg = if (f.has("bearingCentiDeg") && !f.isNull("bearingCentiDeg")) f.getInt("bearingCentiDeg") else null,
                            altitudeCm = if (f.has("altitudeCm") && !f.isNull("altitudeCm")) f.getInt("altitudeCm") else null,
                        ),
                    )
                }
                if (fixes.isNotEmpty()) minuteMap[minuteMs] = fixes
            }
            if (minuteMap.isNotEmpty()) result[boardId] = minuteMap
        }
        return result
    }

    private fun saveCarryoverLocked(data: Map<String, Map<Long, List<RideTrackFix>>>) {
        val boardsObj = JSONObject()
        for ((boardId, minutes) in data) {
            val array = JSONArray()
            for ((minuteMs, fixes) in minutes) {
                val fixesArray = JSONArray()
                for (fix in fixes) {
                    fixesArray.put(
                        JSONObject().apply {
                            put("fixAtMs", fix.fixAtMs)
                            put("latitudeE7", fix.latitudeE7)
                            put("longitudeE7", fix.longitudeE7)
                            fix.accuracyCm?.let { put("accuracyCm", it) }
                            fix.gpsSpeedCentiMps?.let { put("gpsSpeedCentiMps", it) }
                            fix.bearingCentiDeg?.let { put("bearingCentiDeg", it) }
                            fix.altitudeCm?.let { put("altitudeCm", it) }
                        },
                    )
                }
                array.put(
                    JSONObject().apply {
                        put("phoneMinuteStartMs", minuteMs)
                        put("fixes", fixesArray)
                    },
                )
            }
            boardsObj.put(boardId, array)
        }
        val root = JSONObject().put("boards", boardsObj)
        try {
            writeAtomic(carryoverFile, root.toString().toByteArray(StandardCharsets.UTF_8))
        } catch (error: IOException) {
            onDiagnostic("fix carryover write failed: ${error.message}", true)
        }
    }

    private fun writeAtomic(target: File, bytes: ByteArray) {
        target.parentFile?.mkdirs()
        val tmp = File(target.path + TMP_SUFFIX)
        try {
            FileOutputStream(tmp).use { out ->
                out.write(bytes)
                out.fd.sync()
            }
            if (!tmp.renameTo(target)) {
                if (target.exists() && !target.delete() || !tmp.renameTo(target)) {
                    throw IOException("Could not replace ${target.name}")
                }
            }
        } catch (error: IOException) {
            if (tmp.exists()) tmp.delete()
            throw error
        }
    }
}

@MainThread
internal object StandaloneQueueState {
    val snapshot = mutableStateOf(StandaloneQueueSnapshot())
}

internal fun standaloneStorageRoot(context: Context): File = File(context.applicationContext.filesDir, "standalone-rides")
