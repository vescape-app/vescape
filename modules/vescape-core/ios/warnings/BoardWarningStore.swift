import Foundation
import GRDB
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/warnings/BoardWarningRegistry.kt `BoardWarning`
/// @parity /modules/vescape-core/src/index.ts `BoardWarning`
struct BoardWarning {
  let boardId: String
  let kind: String
  let severity: String
  let firstDetectedAtMs: Int64
  let lastDetectedAtMs: Int64
  let payloadJson: String

  func toMap() -> [String: Any?] {
    [
      "boardId": boardId,
      "kind": kind,
      "severity": severity,
      "firstDetectedAtMs": firstDetectedAtMs,
      "lastDetectedAtMs": lastDetectedAtMs,
      "payloadJson": payloadJson,
    ]
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt
struct BoardWarningStore {
  private struct InvalidSeverity: Error {}
  private struct WriterUnavailable: Error {}
  private let resolveWriter: () -> DatabaseWriter?
  static let shared = BoardWarningStore { VescapeDatabase.pool }
  init(_ resolveWriter: @escaping () -> DatabaseWriter?) { self.resolveWriter = resolveWriter }
  init(dbWriter: DatabaseWriter) { self.resolveWriter = { dbWriter } }

  private struct Record: Codable, Equatable, FetchableRecord, PersistableRecord {
    static let databaseTableName = "board_warnings"
    let boardId: String; let kind: String; let severity: String
    let firstDetectedAt: Int64; let lastDetectedAt: Int64; let payloadJson: String
    enum CodingKeys: String, CodingKey {
      case boardId = "board_id", kind, severity
      case firstDetectedAt = "first_detected_at", lastDetectedAt = "last_detected_at", payloadJson = "payload_json"
    }
    func warning() throws -> BoardWarning {
      guard severity == "warn" || severity == "critical" else { throw InvalidSeverity() }
      return .init(boardId: boardId, kind: kind, severity: severity, firstDetectedAtMs: firstDetectedAt, lastDetectedAtMs: lastDetectedAt, payloadJson: payloadJson)
    }
  }

  private func writer() throws -> DatabaseWriter {
    guard let writer = resolveWriter() else { throw WriterUnavailable() }
    return writer
  }
  func get(_ boardId: String, _ kind: String) throws -> BoardWarning? {
    try writer().read { db in try Record.fetchOne(db, key: ["board_id": boardId, "kind": kind]).map { try $0.warning() } }
  }
  func getForBoard(_ boardId: String) throws -> [BoardWarning] {
    try writer().read { db in try Record.filter(Column("board_id") == boardId).order(Column("first_detected_at")).fetchAll(db).map { try $0.warning() } }
  }
  func getAll() throws -> [BoardWarning] {
    try writer().read { db in try Record.order(Column("board_id"), Column("first_detected_at")).fetchAll(db).map { try $0.warning() } }
  }
  func upsert(_ warning: BoardWarning) throws {
    try writer().write { db in try Record(boardId: warning.boardId, kind: warning.kind, severity: warning.severity, firstDetectedAt: warning.firstDetectedAtMs, lastDetectedAt: warning.lastDetectedAtMs, payloadJson: warning.payloadJson).save(db) }
  }
  @discardableResult func delete(_ boardId: String, _ kind: String, clearedAtMs: Int64 = epochNowMs()) throws -> Bool {
    try writer().write { db in try Self.delete(db, boardId, kind, clearedAtMs: clearedAtMs) }
  }
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `clearBoardWarnings`
  @discardableResult func deleteForBoard(_ boardId: String, clearedAtMs: Int64 = epochNowMs()) throws -> Bool {
    try writer().write { db in
      let kinds = try String.fetchAll(db, sql: "SELECT kind FROM board_warnings WHERE board_id = ?", arguments: [boardId])
      return try kinds.reduce(false) { try Self.delete(db, boardId, $1, clearedAtMs: clearedAtMs) || $0 }
    }
  }
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `deleteBoardWarning`
  private static func delete(_ db: Database, _ boardId: String, _ kind: String, clearedAtMs: Int64) throws -> Bool {
    try stampClearance(db, boardId: boardId, kind: kind, clearedAtMs: clearedAtMs)
    let deleted = try Record.deleteOne(db, key: ["board_id": boardId, "kind": kind])
    if deleted { try SyncActionLog.record(db, .boardWarning(boardId: boardId, kind: kind), deletedAt: clearedAtMs) }
    return deleted
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `getBoardWarningClearance`
  static func clearance(_ db: Database, boardId: String, kind: String) throws -> Int64? {
    try Int64.fetchOne(
      db, sql: "SELECT cleared_at FROM board_warning_clearances WHERE board_id = ? AND kind = ?", arguments: [boardId, kind])
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `stampBoardWarningClearance`
  static func stampClearance(_ db: Database, boardId: String, kind: String, clearedAtMs: Int64) throws {
    try db.execute(
      sql: """
        INSERT OR REPLACE INTO board_warning_clearances (board_id, kind, cleared_at)
        VALUES (:boardId, :kind, MAX(:clearedAt, IFNULL(
          (SELECT cleared_at FROM board_warning_clearances WHERE board_id = :boardId AND kind = :kind), 0)))
        """, arguments: ["boardId": boardId, "kind": kind, "clearedAt": clearedAtMs])
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `stampBoardWarningClearances`
  static func stampClearances(_ db: Database, boardId: String, clearedAtMs: Int64) throws {
    try db.execute(
      sql: """
        INSERT OR REPLACE INTO board_warning_clearances (board_id, kind, cleared_at)
        SELECT w.board_id, w.kind, MAX(:clearedAt, IFNULL(c.cleared_at, 0)) FROM board_warnings w
        LEFT JOIN board_warning_clearances c ON c.board_id = w.board_id AND c.kind = w.kind
        WHERE w.board_id = :boardId
        """, arguments: ["boardId": boardId, "clearedAt": clearedAtMs])
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalBoardStatePersistence.kt `mergeWarning`
  static func merge(_ db: Database, boardId: String, _ incoming: StandaloneBoardWarning, nowMs: Int64) throws -> Bool {
    guard incoming.kind == BoardWarningKind.cellSpread.rawValue else { return false }
    let lastDetectedAtMs = min(incoming.lastDetectedAtMs, nowMs)
    let firstDetectedAtMs = min(incoming.firstDetectedAtMs, lastDetectedAtMs)
    if let clearedAtMs = try clearance(db, boardId: boardId, kind: incoming.kind), lastDetectedAtMs <= clearedAtMs {
      return false
    }
    let stored = try Record.fetchOne(db, key: ["board_id": boardId, "kind": incoming.kind])
    let kept = stored.flatMap { lastDetectedAtMs > $0.lastDetectedAt ? nil : $0 }
    let merged = Record(
      boardId: boardId, kind: incoming.kind, severity: kept?.severity ?? incoming.severity.rawValue,
      firstDetectedAt: min(firstDetectedAtMs, stored?.firstDetectedAt ?? firstDetectedAtMs),
      lastDetectedAt: max(lastDetectedAtMs, stored?.lastDetectedAt ?? lastDetectedAtMs),
      payloadJson: kept?.payloadJson ?? incoming.payloadJson)
    if merged == stored { return false }
    try merged.save(db)
    return true
  }
}

private func epochNowMs() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
