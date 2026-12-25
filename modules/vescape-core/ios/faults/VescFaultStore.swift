import Foundation
import GRDB

enum VescFaultStoreError: Error {
  case unavailable
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt
struct VescFaultStore: VescFaultStoring {
  private struct Record: Codable, FetchableRecord, PersistableRecord {
    static let databaseTableName = "vesc_fault_occurrences"
    let id: String
    let boardId: String
    let code: Int
    let occurredAt: Int64
    let lastObservedAt: Int64
    let clearedAt: Int64?
    let dismissed: Bool

    enum CodingKeys: String, CodingKey {
      case id, code, dismissed
      case boardId = "board_id"
      case occurredAt = "occurred_at"
      case lastObservedAt = "last_observed_at"
      case clearedAt = "cleared_at"
    }

    init(_ occurrence: VescFaultOccurrence) {
      id = occurrence.id; boardId = occurrence.boardId; code = occurrence.code
      occurredAt = occurrence.occurredAtMs; lastObservedAt = occurrence.lastObservedAtMs
      clearedAt = occurrence.clearedAtMs; dismissed = occurrence.dismissed
    }

    var occurrence: VescFaultOccurrence {
      .init(id: id, boardId: boardId, code: code, occurredAtMs: occurredAt,
            lastObservedAtMs: lastObservedAt, clearedAtMs: clearedAt, dismissed: dismissed)
    }
  }
  private let resolveWriter: () -> DatabaseWriter?

  static let shared = VescFaultStore { VescapeDatabase.pool }

  init(_ resolveWriter: @escaping () -> DatabaseWriter?) {
    self.resolveWriter = resolveWriter
  }

  init(dbWriter: DatabaseWriter) {
    self.resolveWriter = { dbWriter }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/DatabaseEntities.kt `VescFaultOccurrenceEntity`
  static func createTables(_ db: Database) throws {
    try PersistenceSchema.createVescFaults(db)
  }

  func getForBoard(_ boardId: String) throws -> [VescFaultOccurrence] {
    try writer().read { db in
      try Record.filter(Column("board_id") == boardId)
        .order(Column("occurred_at").desc, Column.rowID.desc).fetchAll(db).map(\.occurrence)
    }
  }

  func getAll() throws -> [VescFaultOccurrence] {
    try writer().read { db in
      try Record.order(Column("board_id"), Column("occurred_at").desc, Column.rowID.desc)
        .fetchAll(db).map(\.occurrence)
    }
  }

  func openLive(_ boardId: String) throws -> VescFaultOccurrence? {
    try writer().read { db in
      try Record.filter(Column("board_id") == boardId && Column("cleared_at") == nil)
        .order(Column("occurred_at").desc, Column.rowID.desc).fetchOne(db)?.occurrence
    }
  }

  @discardableResult func upsert(_ occurrence: VescFaultOccurrence) throws -> Bool {
    try writer().write { db in _ = try Self.upsert(db, occurrence) }
    return true
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `upsertVescFault`
  static func upsert(_ db: Database, _ occurrence: VescFaultOccurrence) throws -> Bool {
    if try !Record.exists(db, key: occurrence.id) {
      try Record(occurrence).insert(db)
      return true
    }
    return try updateLifecycle(db, id: occurrence.id, lastObservedAtMs: occurrence.lastObservedAtMs, clearedAtMs: occurrence.clearedAtMs)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `updateVescFaultLifecycle`
  static func updateLifecycle(_ db: Database, id: String, lastObservedAtMs: Int64, clearedAtMs: Int64?) throws -> Bool {
    try db.execute(
      sql: """
        UPDATE vesc_fault_occurrences SET last_observed_at = MAX(last_observed_at, :lastObservedAt),
          cleared_at = COALESCE(MIN(cleared_at, :clearedAt), cleared_at, :clearedAt)
        WHERE id = :id AND (last_observed_at < :lastObservedAt
          OR (:clearedAt IS NOT NULL AND (cleared_at IS NULL OR cleared_at > :clearedAt)))
        """, arguments: ["id": id, "lastObservedAt": lastObservedAtMs, "clearedAt": clearedAtMs])
    return db.changesCount > 0
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `getOpenVescFaults`
  static func open(_ db: Database, boardId: String) throws -> [VescFaultOccurrence] {
    try Record.filter(Column("board_id") == boardId && Column("cleared_at") == nil).fetchAll(db).map(\.occurrence)
  }

  @discardableResult
  func setDismissed(_ id: String, _ dismissed: Bool) throws -> Bool {
    try writer().write { db in
      try Record.filter(key: id).updateAll(db, Column("dismissed").set(to: dismissed)) > 0
    }
  }

  private func writer() throws -> DatabaseWriter {
    guard let writer = resolveWriter() else { throw VescFaultStoreError.unavailable }
    return writer
  }
}
