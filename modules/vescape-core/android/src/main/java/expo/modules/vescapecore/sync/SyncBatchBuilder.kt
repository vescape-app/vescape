package expo.modules.vescapecore.sync

/** @parity /modules/vescape-core/ios/sync/SyncBatchBuilder.swift `SyncChunkKey` */
data class SyncChunkKey(val table: SyncTable, val boardId: String, val minuteStartMs: Long)

/** @parity /modules/vescape-core/ios/sync/SyncBatchBuilder.swift `SyncUploadedChunk` */
data class SyncUploadedChunk(val key: SyncChunkKey, val rowId: Long, val updatedAt: Long, val baseUpdatedAt: Long?)

/**
 * @parity /modules/vescape-core/ios/sync/SyncBatchBuilder.swift `SyncPendingRow`
 */
data class SyncPendingRow(val cursor: Long, val json: String, val chunk: SyncUploadedChunk? = null) {
  val byteCount: Int = json.toByteArray(Charsets.UTF_8).size
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncBatchBuilder.swift `SyncPendingTable`
 */
data class SyncPendingTable(val table: SyncTable, val rows: List<SyncPendingRow>)

/**
 * @parity /modules/vescape-core/ios/sync/SyncBatchBuilder.swift `SyncBatchBuild`
 */
sealed interface SyncBatchBuild {
  data object Empty : SyncBatchBuild

  data class Ready(
    val body: String,
    val counts: Map<SyncTable, Int>,
    val advances: Map<SyncTable, Long>,
    val rowCount: Int,
    val byteCount: Int,
    val chunks: List<SyncUploadedChunk> = emptyList(),
  ) : SyncBatchBuild

  data class RowTooLarge(val table: SyncTable, val cursor: Long, val byteCount: Int) : SyncBatchBuild
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncBatchBuilder.swift `SyncBatchBuilder`
 */
object SyncBatchBuilder {
  fun build(
    pending: List<SyncPendingTable>,
    rowCap: Int = MAX_SYNC_BATCH_ROWS,
    byteCap: Int = MAX_SYNC_BATCH_BYTES,
  ): SyncBatchBuild {
    val ordered = pending
      .filter { it.rows.isNotEmpty() }
      .sortedBy { it.table.ordinal }
    if (ordered.isEmpty()) return SyncBatchBuild.Empty

    val body = StringBuilder("{")
    val counts = LinkedHashMap<SyncTable, Int>()
    val advances = LinkedHashMap<SyncTable, Long>()
    val chunks = ArrayList<SyncUploadedChunk>()
    var rowCount = 0
    var byteCount = 2

    for (group in ordered) {
      if (rowCount >= rowCap) break
      val header = (if (counts.isEmpty()) "" else ",") + "\"" + group.table.wire + "\":["
      val tableOverhead = header.length + 1
      if (byteCount + tableOverhead > byteCap) break

      var opened = false
      var truncated = false
      for (row in group.rows) {
        if (rowCount >= rowCap) break
        val rowCost = row.byteCount + if (opened) 1 else 0
        val overhead = if (opened) 0 else tableOverhead
        if (byteCount + overhead + rowCost > byteCap) {
          if (counts.isEmpty() && !opened && 2 + tableOverhead + row.byteCount > byteCap) {
            return SyncBatchBuild.RowTooLarge(group.table, row.cursor, row.byteCount)
          }
          truncated = true
          break
        }

        if (!opened) {
          body.append(header)
          byteCount += tableOverhead
          counts[group.table] = 0
          opened = true
        } else {
          body.append(',')
        }
        body.append(row.json)
        byteCount += rowCost
        rowCount += 1
        counts[group.table] = counts.getValue(group.table) + 1
        advances[group.table] = row.cursor
        row.chunk?.let(chunks::add)
      }
      if (opened) body.append(']')
      if (truncated) break
    }

    if (counts.isEmpty()) return SyncBatchBuild.Empty
    body.append('}')
    return SyncBatchBuild.Ready(
      body = body.toString(),
      counts = counts,
      advances = advances,
      rowCount = rowCount,
      byteCount = byteCount,
      chunks = chunks,
    )
  }
}
