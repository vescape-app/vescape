package app.vescape.wear

import android.content.Context
import androidx.annotation.AnyThread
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
internal const val CARRYOVER_EXPIRY_MS = 3L * 60_000L
private const val BATCH_SUFFIX = ".json"
private const val CORRUPT_SUFFIX = ".corrupt"
private const val TMP_SUFFIX = ".tmp"
private const val MAX_CARRYOVER_MINUTES_PER_BOARD = 4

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

internal data class QuarantinedPartialRecord(
    val id: String,
    val sizeBytes: Long,
    val reason: String,
    val quarantinedAtMs: Long,
)

internal data class StandaloneQueueSnapshot(
    val usedBytes: Long = 0L,
    val capBytes: Long = STANDALONE_QUEUE_CAP_BYTES,
    val warnBytes: Long = STANDALONE_QUEUE_WARN_BYTES,
    val storageLevel: StandaloneStorageLevel = StandaloneStorageLevel.NORMAL,
    val records: List<QueuedBatchRecord> = emptyList(),
    val quarantinedPartials: List<QuarantinedPartialRecord> = emptyList(),
) {
    val pendingCount: Int get() = records.count { it.state == QueuedBatchState.PENDING }
    val stagedCount: Int get() = records.count { it.state == QueuedBatchState.STAGED }
    val corruptCount: Int get() = quarantinedPartials.size
    val stagedRecords: List<QueuedBatchRecord>
        get() = records.filter { it.state == QueuedBatchState.STAGED }
    val attentionRecords: List<QueuedBatchRecord>
        get() = records.filter { it.state == QueuedBatchState.BLOCKED || it.state == QueuedBatchState.REJECTED }
}

internal sealed interface PartialWriteResult {
    data object Written : PartialWriteResult
    data object CapReached : PartialWriteResult
    data class Failed(val error: IOException) : PartialWriteResult
}

internal sealed interface BatchSealResult {
    data class Sealed(val record: QueuedBatchRecord) : BatchSealResult
    data object IdInUse : BatchSealResult
    data class Failed(val reason: String) : BatchSealResult
}

internal data class PartialRecoveryResult(
    val recovered: Int,
    val corrupt: Int,
)

private data class RefusedWrite(val batchId: String, val growthBytes: Long)

private data class CarryoverEntry(
    val phoneMinuteStartMs: Long,
    val savedAtMs: Long,
    val fixes: List<RideTrackFix>,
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
    private val readFileBytes: (File) -> ByteArray = File::readBytes,
) {
    private val lock = Any()
    private val activePartialsLock = Any()
    private val activePartials = HashSet<String>()
    private var refusedWrite: RefusedWrite? = null
    private val partialsDir = File(rootDir, "partials")
    private val queueDir = File(rootDir, "queue")
    private val quarantineDir = File(rootDir, "quarantine")
    private val indexFile = File(rootDir, "queue-index.json")
    private val quarantineIndexFile = File(rootDir, "quarantine-index.json")
    private val carryoverFile = File(rootDir, "fix-carryover.json")

    @AnyThread
    fun registerActivePartial(batchId: String) {
        synchronized(activePartialsLock) { activePartials.add(batchId) }
    }

    @AnyThread
    fun unregisterActivePartial(batchId: String) {
        synchronized(activePartialsLock) { activePartials.remove(batchId) }
    }

    @AnyThread
    fun isPartialActive(batchId: String): Boolean = synchronized(activePartialsLock) { batchId in activePartials }

    @WorkerThread
    fun snapshot(): StandaloneQueueSnapshot = synchronized(lock) { snapshotLocked(loadIndexLocked()) }

    @WorkerThread
    fun writePartial(batch: StandaloneRideBatch, ignoreCap: Boolean = false): PartialWriteResult = synchronized(lock) {
        val bytes = StandaloneRideBatchCodec.encode(batch)
        val target = partialFile(batch.batchId)
        val currentSize = if (target.exists()) target.length() else 0L
        val growthBytes = bytes.size.toLong() - currentSize
        if (!ignoreCap && totalUsedBytesLocked() + growthBytes > capBytes) {
            refusedWrite = RefusedWrite(batch.batchId, growthBytes)
            return PartialWriteResult.CapReached
        }
        try {
            writeAtomic(target, bytes)
            refusedWrite = null
            PartialWriteResult.Written
        } catch (error: IOException) {
            onDiagnostic("partial write failed: ${error.message}", true)
            PartialWriteResult.Failed(error)
        }
    }

    @WorkerThread
    fun sealBatch(
        batch: StandaloneRideBatch,
        deletePartialId: String? = null,
        carryoverByPhoneMinute: Map<Long, List<RideTrackFix>> = emptyMap(),
    ): BatchSealResult = synchronized(lock) {
        if (!batch.hasContent()) return BatchSealResult.Failed("Batch has no ride data")
        val bytes = StandaloneRideBatchCodec.encode(batch)
        val target = queueFile(batch.batchId)
        val records = loadIndexLocked().toMutableList()
        if (target.exists()) {
            val existingBytes = try {
                readFileBytes(target)
            } catch (error: IOException) {
                onDiagnostic("batch seal check failed: ${error.message}", true)
                return BatchSealResult.Failed(error.message ?: "Sealed batch unreadable")
            }
            if (!existingBytes.contentEquals(bytes)) {
                onDiagnostic("refused to reuse sealed batch id ${batch.batchId.take(8)}", true)
                return BatchSealResult.IdInUse
            }
            val existingRecord = records.firstOrNull { it.batchId == batch.batchId }
            if (existingRecord != null) {
                finishSealLocked(batch.batchId, deletePartialId)
                return BatchSealResult.Sealed(existingRecord)
            }
        } else if (records.any { it.batchId == batch.batchId }) {
            onDiagnostic("refused to reuse indexed batch id ${batch.batchId.take(8)}", true)
            return BatchSealResult.IdInUse
        }
        try {
            writeAtomic(target, bytes)
        } catch (error: IOException) {
            onDiagnostic("batch seal failed: ${error.message}", true)
            return BatchSealResult.Failed(error.message ?: "Batch write failed")
        }
        if (carryoverByPhoneMinute.isNotEmpty()) {
            recordCarryoverLocked(batch.boardId, carryoverByPhoneMinute)
        }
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
        finishSealLocked(batch.batchId, deletePartialId)
        BatchSealResult.Sealed(record)
    }

    @WorkerThread
    fun recoverPartials(): PartialRecoveryResult = synchronized(lock) {
        cleanTempFilesLocked(partialsDir)
        cleanTempFilesLocked(queueDir)
        cleanTempFilesLocked(quarantineDir)
        loadAndPruneCarryoverLocked()
        val records = reconcileQueueIndexLocked().toMutableList()
        reconcileQuarantineLocked()
        val queuedIds = records.mapTo(HashSet()) { it.batchId }
        var recovered = 0
        var corrupt = 0
        val files = partialsDir.listFiles().orEmpty()
            .filter { it.isFile && it.name.endsWith(BATCH_SUFFIX) }
            .sortedBy { it.lastModified() }
        for (file in files) {
            val id = file.name.removeSuffix(BATCH_SUFFIX)
            if (isPartialActive(id)) continue
            if (id in queuedIds) {
                deleteFileLocked(file, "stale partial")
                continue
            }
            val bytes = try {
                readFileBytes(file)
            } catch (error: IOException) {
                onDiagnostic("partial ${id.take(8)} unreadable, keeping file: ${error.message}", true)
                continue
            }
            val batch = try {
                StandaloneRideBatchCodec.decode(bytes)
            } catch (error: StandaloneWireException) {
                corrupt += 1
                quarantinePartialLocked(file, id, error)
                continue
            }
            if (!batch.hasContent()) {
                deleteFileLocked(file, "empty partial")
                continue
            }
            val carryover = extractCarryoverPhoneMinutes(batch)
            val sealed = sealBatch(
                batch = batch,
                deletePartialId = id,
                carryoverByPhoneMinute = carryover,
            )
            if (sealed is BatchSealResult.Sealed) {
                queuedIds.add(id)
                recovered += 1
                onDiagnostic("recovered partial ride ${id.take(8)}", false)
            }
        }
        PartialRecoveryResult(recovered = recovered, corrupt = corrupt)
    }

    @WorkerThread
    fun carryoverPhoneFixesFor(boardId: String, phoneMinuteStartMs: Long): List<RideTrackFix> = synchronized(lock) {
        val all = loadAndPruneCarryoverLocked()
        all[boardId]?.get(phoneMinuteStartMs)?.fixes.orEmpty()
    }

    @WorkerThread
    fun pruneExpiredCarryover(): Long? = synchronized(lock) {
        val remaining = loadAndPruneCarryoverLocked()
        if (!carryoverFile.exists()) return null
        val now = nowMs()
        remaining.values.flatMap { it.values }
            .minOfOrNull { CARRYOVER_EXPIRY_MS - (now - it.savedAtMs) }
            ?.coerceIn(1L, CARRYOVER_EXPIRY_MS)
            ?: CARRYOVER_EXPIRY_MS
    }

    @WorkerThread
    fun needsBackgroundSync(): Boolean = synchronized(lock) {
        carryoverFile.exists() ||
            partialsDir.listFiles().orEmpty().any { it.isFile && it.name.endsWith(BATCH_SUFFIX) } ||
            loadIndexLocked().any { it.state == QueuedBatchState.PENDING || it.state == QueuedBatchState.STAGED }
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
                loadAndPruneCarryoverLocked()
            }
            BatchAckStatus.FENCED -> {
                deleteFileLocked(queueFile(ack.batchId), "fenced batch")
                records.removeAt(index)
                onDiagnostic("batch ${ack.batchId.take(8)} fenced by phone reset/restore, discarded", true)
                loadAndPruneCarryoverLocked()
            }
            BatchAckStatus.STAGED -> {
                if (current.state == QueuedBatchState.REJECTED) {
                    return snapshotLocked(records)
                }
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
        loadAndPruneCarryoverLocked()
        snapshotLocked(records)
    }

    @WorkerThread
    fun discardQuarantinedPartial(id: String): StandaloneQueueSnapshot = synchronized(lock) {
        val items = reconcileQuarantineLocked().toMutableList()
        val removed = items.removeAll { it.id == id }
        deleteFileLocked(quarantineFile(id), "quarantined partial")
        if (removed) {
            saveQuarantineIndexLocked(items)
            onDiagnostic("discarded corrupt partial ${id.take(8)}", true)
        }
        snapshotLocked(loadIndexLocked())
    }

    @WorkerThread
    fun pendingBatches(): List<QueuedBatchRecord> = synchronized(lock) {
        loadIndexLocked().filter { it.state == QueuedBatchState.PENDING }.sortedBy { it.createdAtMs }
    }

    @WorkerThread
    fun stagedBatches(): List<QueuedBatchRecord> = synchronized(lock) {
        loadIndexLocked().filter { it.state == QueuedBatchState.STAGED }.sortedBy { it.createdAtMs }
    }

    @WorkerThread
    fun recordAttempt(batchId: String): Int = synchronized(lock) {
        val records = loadIndexLocked().toMutableList()
        val index = records.indexOfFirst { it.batchId == batchId }
        if (index >= 0) {
            val current = records[index]
            val nextAttempts = current.attempts + 1
            records[index] = current.copy(
                lastAttemptAtMs = nowMs(),
                attempts = nextAttempts,
            )
            saveIndexLocked(records)
            return nextAttempts
        }
        0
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
    fun verifyQueuedBatch(batchId: String): Boolean = synchronized(lock) {
        try {
            StandaloneRideBatchCodec.decode(readFileBytes(queueFile(batchId)))
            true
        } catch (error: StandaloneWireException) {
            markLocalCorrupt(batchId, "Local batch file corrupt: ${error.message}")
            false
        } catch (error: IOException) {
            onDiagnostic("batch ${batchId.take(8)} check failed: ${error.message}", true)
            true
        }
    }

    @WorkerThread
    fun batchFile(batchId: String): File = queueFile(batchId)

    @WorkerThread
    fun quarantinedFile(id: String): File = quarantineFile(id)

    private fun partialFile(batchId: String): File = File(partialsDir, "$batchId$BATCH_SUFFIX")

    private fun queueFile(batchId: String): File = File(queueDir, "$batchId$BATCH_SUFFIX")

    private fun quarantineFile(id: String): File = File(quarantineDir, "$id$CORRUPT_SUFFIX")

    private fun finishSealLocked(batchId: String, deletePartialId: String?) {
        if (refusedWrite?.batchId == batchId || refusedWrite?.batchId == deletePartialId) refusedWrite = null
        deletePartialId?.let { deleteFileLocked(partialFile(it), "partial") }
    }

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
        val quarantined = quarantineDir.listFiles().orEmpty().filter { it.isFile && it.name.endsWith(CORRUPT_SUFFIX) }.sumOf { it.length() }
        return queued + partials + quarantined
    }

    private fun storageLevelFor(bytes: Long): StandaloneStorageLevel = when {
        bytes >= capBytes || bytes + (refusedWrite?.growthBytes ?: 0L) > capBytes -> StandaloneStorageLevel.FULL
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
            quarantinedPartials = reconcileQuarantineLocked(),
        )
    }

    private fun quarantinePartialLocked(file: File, id: String, error: StandaloneWireException) {
        quarantineDir.mkdirs()
        val target = quarantineFile(id)
        if (target.exists()) deleteFileLocked(target, "previous quarantined partial")
        val moved = file.renameTo(target)
        val sizeBytes = if (moved) target.length() else file.length()
        val reason = if (error.unsupportedMinReaderVersion != null) {
            "Unsupported partial format (v${error.unsupportedMinReaderVersion})"
        } else {
            error.message ?: "Corrupt partial ride"
        }
        val items = loadQuarantineIndexLocked().toMutableList()
        items.removeAll { it.id == id }
        items.add(
            QuarantinedPartialRecord(
                id = id,
                sizeBytes = sizeBytes,
                reason = reason,
                quarantinedAtMs = nowMs(),
            ),
        )
        saveQuarantineIndexLocked(items)
        onDiagnostic("corrupt partial ${id.take(8)} quarantined: $reason", true)
    }

    private fun reconcileQuarantineLocked(): List<QuarantinedPartialRecord> {
        val indexed = loadQuarantineIndexLocked().associateBy { it.id }.toMutableMap()
        val files = quarantineDir.listFiles().orEmpty()
            .filter { it.isFile && it.name.endsWith(CORRUPT_SUFFIX) }
            .sortedBy { it.lastModified() }
        val existingIds = HashSet<String>()
        var changed = false
        for (file in files) {
            val id = file.name.removeSuffix(CORRUPT_SUFFIX)
            existingIds.add(id)
            val current = indexed[id]
            if (current == null) {
                indexed[id] = QuarantinedPartialRecord(
                    id = id,
                    sizeBytes = file.length(),
                    reason = "Corrupt partial ride",
                    quarantinedAtMs = file.lastModified().takeIf { it > 0L } ?: nowMs(),
                )
                changed = true
            } else if (current.sizeBytes != file.length()) {
                indexed[id] = current.copy(sizeBytes = file.length())
                changed = true
            }
        }
        val removed = indexed.keys.filter { it !in existingIds }
        for (id in removed) {
            indexed.remove(id)
            changed = true
        }
        val list = indexed.values.sortedBy { it.quarantinedAtMs }
        if (changed) saveQuarantineIndexLocked(list)
        return list
    }

    private fun loadQuarantineIndexLocked(): List<QuarantinedPartialRecord> {
        val bytes = try {
            quarantineIndexFile.readBytes()
        } catch (_: FileNotFoundException) {
            // intentional-suppression: no quarantine index exists before the first quarantined partial
            return emptyList()
        } catch (error: IOException) {
            onDiagnostic("quarantine index read failed: ${error.message}", true)
            return emptyList()
        }
        val array = try {
            JSONArray(String(bytes, StandardCharsets.UTF_8))
        } catch (error: JSONException) {
            onDiagnostic("quarantine index corrupt: ${error.message}", true)
            return emptyList()
        }
        val items = ArrayList<QuarantinedPartialRecord>(array.length())
        for (i in 0 until array.length()) {
            val obj = array.optJSONObject(i) ?: continue
            val id = obj.optString("id", "").takeIf { it.isNotBlank() } ?: continue
            items.add(
                QuarantinedPartialRecord(
                    id = id,
                    sizeBytes = obj.optLong("sizeBytes", 0L),
                    reason = obj.optString("reason", "Corrupt partial ride"),
                    quarantinedAtMs = obj.optLong("quarantinedAtMs", 0L),
                ),
            )
        }
        return items
    }

    private fun saveQuarantineIndexLocked(items: List<QuarantinedPartialRecord>) {
        if (items.isEmpty()) {
            deleteFileLocked(quarantineIndexFile, "quarantine index")
            return
        }
        val array = JSONArray()
        for (item in items) {
            array.put(
                JSONObject().apply {
                    put("id", item.id)
                    put("sizeBytes", item.sizeBytes)
                    put("reason", item.reason)
                    put("quarantinedAtMs", item.quarantinedAtMs)
                },
            )
        }
        try {
            writeAtomic(quarantineIndexFile, array.toString().toByteArray(StandardCharsets.UTF_8))
        } catch (error: IOException) {
            onDiagnostic("quarantine index write failed: ${error.message}", true)
        }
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
            val bytes = try {
                readFileBytes(file)
            } catch (error: IOException) {
                onDiagnostic("queued batch ${id.take(8)} read failed, keeping file: ${error.message}", true)
                continue
            }
            changed = true
            val decoded = try {
                StandaloneRideBatchCodec.decode(bytes)
            } catch (error: StandaloneWireException) {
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

    private fun extractCarryoverPhoneMinutes(batch: StandaloneRideBatch): Map<Long, List<RideTrackFix>> {
        if (batch.rideTrackChunks.isEmpty()) return emptyMap()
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
        return byPhoneMinute.entries
            .sortedBy { it.key }
            .takeLast(MAX_CARRYOVER_MINUTES_PER_BOARD)
            .associate { (minute, fixes) -> minute to fixes.distinctBy { it.fixAtMs }.sortedBy { it.fixAtMs } }
    }

    private fun recordCarryoverLocked(boardId: String, phoneFixesByMinute: Map<Long, List<RideTrackFix>>) {
        val now = nowMs()
        val all = loadAndPruneCarryoverLocked()
        val boardMap = all.getOrPut(boardId) { LinkedHashMap() }
        for ((phoneMinuteStartMs, phoneFixes) in phoneFixesByMinute) {
            if (phoneFixes.isEmpty()) continue
            val existing = boardMap[phoneMinuteStartMs]?.fixes.orEmpty()
            val merged = (existing + phoneFixes)
                .distinctBy { it.fixAtMs }
                .sortedBy { it.fixAtMs }
            boardMap[phoneMinuteStartMs] = CarryoverEntry(
                phoneMinuteStartMs = phoneMinuteStartMs,
                savedAtMs = now,
                fixes = merged,
            )
        }
        val trimmed = boardMap.entries
            .sortedBy { it.key }
            .takeLast(MAX_CARRYOVER_MINUTES_PER_BOARD)
            .associateTo(LinkedHashMap()) { it.key to it.value }
        if (trimmed.isEmpty()) all.remove(boardId) else all[boardId] = trimmed
        saveCarryoverLocked(all)
    }

    private fun loadAndPruneCarryoverLocked(): MutableMap<String, MutableMap<Long, CarryoverEntry>> {
        val loaded = loadCarryoverLocked()
        if (loaded.isEmpty()) return loaded
        val now = nowMs()
        var pruned = false
        val boardIterator = loaded.entries.iterator()
        while (boardIterator.hasNext()) {
            val boardEntry = boardIterator.next()
            val minuteIterator = boardEntry.value.entries.iterator()
            while (minuteIterator.hasNext()) {
                val entry = minuteIterator.next().value
                val ageMs = now - entry.savedAtMs
                if (ageMs >= CARRYOVER_EXPIRY_MS || ageMs < -CARRYOVER_EXPIRY_MS) {
                    minuteIterator.remove()
                    pruned = true
                }
            }
            if (boardEntry.value.isEmpty()) {
                boardIterator.remove()
                pruned = true
            }
        }
        if (pruned) saveCarryoverLocked(loaded)
        return loaded
    }

    private fun loadCarryoverLocked(): MutableMap<String, MutableMap<Long, CarryoverEntry>> {
        val result = LinkedHashMap<String, MutableMap<Long, CarryoverEntry>>()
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
            onDiagnostic("fix carryover corrupt, removed: ${error.message}", true)
            deleteFileLocked(carryoverFile, "fix carryover")
            return result
        }
        val boards = root.optJSONObject("boards") ?: JSONObject()
        val boardKeys = boards.keys()
        while (boardKeys.hasNext()) {
            val boardId = boardKeys.next()
            val minutesArray = boards.optJSONArray(boardId) ?: continue
            val minuteMap = LinkedHashMap<Long, CarryoverEntry>()
            for (i in 0 until minutesArray.length()) {
                val entry = minutesArray.optJSONObject(i) ?: continue
                val minuteMs = entry.optLong("phoneMinuteStartMs", -1L)
                if (minuteMs < 0L) continue
                val savedAtMs = if (entry.has("savedAtMs") && !entry.isNull("savedAtMs")) {
                    entry.optLong("savedAtMs", minuteMs)
                } else {
                    minuteMs
                }
                val fixesArray = entry.optJSONArray("fixes") ?: continue
                val fixes = ArrayList<RideTrackFix>(fixesArray.length())
                for (j in 0 until fixesArray.length()) {
                    val f = fixesArray.optJSONObject(j) ?: continue
                    val parsed = try {
                        RideTrackFix(
                            fixAtMs = f.getLong("fixAtMs"),
                            latitudeE7 = f.getInt("latitudeE7"),
                            longitudeE7 = f.getInt("longitudeE7"),
                            accuracyCm = if (f.has("accuracyCm") && !f.isNull("accuracyCm")) f.getInt("accuracyCm") else null,
                            gpsSpeedCentiMps = if (f.has("gpsSpeedCentiMps") && !f.isNull("gpsSpeedCentiMps")) f.getInt("gpsSpeedCentiMps") else null,
                            bearingCentiDeg = if (f.has("bearingCentiDeg") && !f.isNull("bearingCentiDeg")) f.getInt("bearingCentiDeg") else null,
                            altitudeCm = if (f.has("altitudeCm") && !f.isNull("altitudeCm")) f.getInt("altitudeCm") else null,
                        )
                    } catch (error: JSONException) {
                        onDiagnostic("fix carryover entry skipped: ${error.message}", true)
                        null
                    }
                    if (parsed != null) fixes.add(parsed)
                }
                if (fixes.isNotEmpty()) {
                    minuteMap[minuteMs] = CarryoverEntry(
                        phoneMinuteStartMs = minuteMs,
                        savedAtMs = savedAtMs,
                        fixes = fixes,
                    )
                }
            }
            if (minuteMap.isNotEmpty()) result[boardId] = minuteMap
        }
        if (result.isEmpty()) deleteFileLocked(carryoverFile, "fix carryover")
        return result
    }

    private fun saveCarryoverLocked(data: Map<String, Map<Long, CarryoverEntry>>) {
        if (data.isEmpty()) {
            deleteFileLocked(carryoverFile, "fix carryover")
            return
        }
        val boardsObj = JSONObject()
        for ((boardId, minutes) in data) {
            val array = JSONArray()
            for ((minuteMs, entry) in minutes) {
                val fixesArray = JSONArray()
                for (fix in entry.fixes) {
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
                        put("savedAtMs", entry.savedAtMs)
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
