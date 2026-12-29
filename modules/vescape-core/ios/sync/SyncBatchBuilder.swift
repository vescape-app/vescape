import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncBatchBuilder.kt `SyncChunkKey`
struct SyncChunkKey: Hashable {
  let table: SyncTable
  let boardId: String
  let minuteStartMs: Int64
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncBatchBuilder.kt `SyncUploadedChunk`
struct SyncUploadedChunk: Equatable {
  let key: SyncChunkKey
  let rowId: Int64
  let updatedAt: Int64
  let baseUpdatedAt: Int64?
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncBatchBuilder.kt `SyncPendingRow`
struct SyncPendingRow: Equatable {
  let cursor: Int64
  let json: String
  let byteCount: Int
  let chunk: SyncUploadedChunk?

  init(cursor: Int64, json: String, chunk: SyncUploadedChunk? = nil) {
    self.cursor = cursor
    self.json = json
    self.byteCount = json.utf8.count
    self.chunk = chunk
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncBatchBuilder.kt `SyncPendingTable`
struct SyncPendingTable: Equatable {
  let table: SyncTable
  let rows: [SyncPendingRow]
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncBatchBuilder.kt `SyncBatchBuild`
enum SyncBatchBuild: Equatable {
  case empty
  case ready(
    body: String,
    counts: [SyncTable: Int],
    advances: [SyncTable: Int64],
    rowCount: Int,
    byteCount: Int,
    chunks: [SyncUploadedChunk]
  )
  case rowTooLarge(table: SyncTable, cursor: Int64, byteCount: Int)
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncBatchBuilder.kt `SyncBatchBuilder`
enum SyncBatchBuilder {
  static func build(
    pending: [SyncPendingTable],
    rowCap: Int = MAX_SYNC_BATCH_ROWS,
    byteCap: Int = MAX_SYNC_BATCH_BYTES
  ) -> SyncBatchBuild {
    let ordered = pending
      .filter { !$0.rows.isEmpty }
      .sorted { $0.table.rawValue < $1.table.rawValue }
    if ordered.isEmpty { return .empty }

    var body = "{"
    var counts: [SyncTable: Int] = [:]
    var advances: [SyncTable: Int64] = [:]
    var chunks: [SyncUploadedChunk] = []
    var rowCount = 0
    var byteCount = 2

    for group in ordered {
      if rowCount >= rowCap { break }
      let header = (counts.isEmpty ? "" : ",") + "\"" + group.table.wire + "\":["
      let tableOverhead = header.utf8.count + 1
      if byteCount + tableOverhead > byteCap { break }

      var opened = false
      var truncated = false
      for row in group.rows {
        if rowCount >= rowCap { break }
        let rowCost = row.byteCount + (opened ? 1 : 0)
        let overhead = opened ? 0 : tableOverhead
        if byteCount + overhead + rowCost > byteCap {
          if counts.isEmpty && !opened && 2 + tableOverhead + row.byteCount > byteCap {
            return .rowTooLarge(table: group.table, cursor: row.cursor, byteCount: row.byteCount)
          }
          truncated = true
          break
        }

        if !opened {
          body.append(header)
          byteCount += tableOverhead
          counts[group.table] = 0
          opened = true
        } else {
          body.append(",")
        }
        body.append(row.json)
        byteCount += rowCost
        rowCount += 1
        counts[group.table] = (counts[group.table] ?? 0) + 1
        advances[group.table] = row.cursor
        if let chunk = row.chunk { chunks.append(chunk) }
      }
      if opened { body.append("]") }
      if truncated { break }
    }

    if counts.isEmpty { return .empty }
    body.append("}")
    return .ready(
      body: body,
      counts: counts,
      advances: advances,
      rowCount: rowCount,
      byteCount: byteCount,
      chunks: chunks
    )
  }
}
