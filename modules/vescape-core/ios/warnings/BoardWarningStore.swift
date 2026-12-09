import Foundation
import GRDB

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

  private struct Record: Codable, FetchableRecord, PersistableRecord {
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
  @discardableResult func delete(_ boardId: String, _ kind: String) throws -> Bool {
    try writer().write { db in try Self.delete(db, boardId, kind) }
  }
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `clearBoardWarnings`
  @discardableResult func deleteForBoard(_ boardId: String) throws -> Bool {
    try writer().write { db in
      let kinds = try String.fetchAll(db, sql: "SELECT kind FROM board_warnings WHERE board_id = ?", arguments: [boardId])
      return try kinds.reduce(false) { try Self.delete(db, boardId, $1) || $0 }
    }
  }
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `deleteBoardWarning`
  private static func delete(_ db: Database, _ boardId: String, _ kind: String) throws -> Bool {
    let deleted = try Record.deleteOne(db, key: ["board_id": boardId, "kind": kind])
    if deleted { try SyncActionLog.record(db, .boardWarning(boardId: boardId, kind: kind)) }
    return deleted
  }
}
