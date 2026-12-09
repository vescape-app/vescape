import Foundation
import GRDB

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncStore.kt `SyncBinding`
struct SyncBinding: Equatable {
  let accountId: String
  let serverBaseUrl: String
  let boundAt: Int64
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncStore.kt `SyncPendingSummary`
struct SyncPendingSummary: Equatable {
  let pendingRows: Int
  let pendingBytes: Int64
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncStore.kt `SyncBindResult`
struct SyncBindResult: Equatable {
  let binding: SyncBinding
  let resetOccurred: Bool
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncStore.kt `SyncStore`
final class SyncStore {
  private let databaseProvider: () throws -> any DatabaseWriter
  private let fence: DatabaseReplacementFence
  private let tables: [SyncTable]

  init(
    databaseProvider: @escaping () throws -> any DatabaseWriter = { try VescapeDatabase.requirePool() },
    fence: DatabaseReplacementFence = .process,
    tables: [SyncTable] = SyncTable.entityTables
  ) {
    self.databaseProvider = databaseProvider
    self.fence = fence
    self.tables = tables
  }

  func readBinding() throws -> SyncBinding? {
    try databaseProvider().read { db in
      guard let row = try Row.fetchOne(
        db,
        sql: "SELECT account_id, server_base_url, bound_at FROM sync_binding WHERE id = 1"
      ) else { return nil }
      return SyncBinding(
        accountId: row[0],
        serverBaseUrl: row[1],
        boundAt: row[2]
      )
    }
  }

  func bindAccount(accountId: String, serverBaseUrl: String, nowMs: Int64) throws -> SyncBindResult {
    let normalizedOrigin = serverBaseUrl.hasSuffix("/") ? String(serverBaseUrl.dropLast()) : serverBaseUrl
    return try databaseProvider().write { db in
      let existing: SyncBinding? = try Row.fetchOne(
        db,
        sql: "SELECT account_id, server_base_url, bound_at FROM sync_binding WHERE id = 1"
      ).map { row in
        SyncBinding(accountId: row[0], serverBaseUrl: row[1], boundAt: row[2])
      }
      if let existing, existing.accountId == accountId && existing.serverBaseUrl == normalizedOrigin {
        return SyncBindResult(binding: existing, resetOccurred: false)
      }
      let resetOccurred = existing != nil
      if resetOccurred {
        try db.execute(sql: "DELETE FROM sync_binding")
        try db.execute(sql: "DELETE FROM sync_cursors")
        try db.execute(sql: "DELETE FROM sync_actions")
      }
      try db.execute(
        sql: "INSERT OR REPLACE INTO sync_binding (id, account_id, server_base_url, bound_at) VALUES (1, ?, ?, ?)",
        arguments: [accountId, normalizedOrigin, nowMs]
      )
      return SyncBindResult(
        binding: SyncBinding(accountId: accountId, serverBaseUrl: normalizedOrigin, boundAt: nowMs),
        resetOccurred: resetOccurred
      )
    }
  }

  func clearBindingAndCursors() throws {
    try databaseProvider().write { db in
      try db.execute(sql: "DELETE FROM sync_binding")
      try db.execute(sql: "DELETE FROM sync_cursors")
    }
  }

  func readSyncWifiOnly() throws -> Bool {
    try databaseProvider().read { db in
      guard let raw = try String.fetchOne(
        db,
        sql: "SELECT value_json FROM app_settings WHERE key = 'syncWifiOnly'"
      ) else { return false }
      return raw.trimmingCharacters(in: .whitespacesAndNewlines) == "true"
    }
  }

  func readCursor(_ table: SyncTable) throws -> Int64 {
    try databaseProvider().read { db in
      try readCursors(db)[table] ?? 0
    }
  }

  func pendingSummary() throws -> SyncPendingSummary {
    try databaseProvider().read { db in
      let cursors = try readCursors(db)
      var totalRows = 0
      var totalBytes: Int64 = 0
      for table in tables {
        let cursor = cursors[table] ?? 0
        let (rows, bytes) = try countPending(db, table: table, cursor: cursor)
        totalRows += rows
        totalBytes += bytes
      }
      return SyncPendingSummary(pendingRows: totalRows, pendingBytes: totalBytes)
    }
  }

  func pendingCount() throws -> Int {
    try pendingSummary().pendingRows
  }

  func readPending(rowCap: Int) throws -> SyncPendingSnapshot {
    let ticket = fence.ticket()
    let groups: [SyncPendingTable] = try databaseProvider().read { db in
      let cursors = try readCursors(db)
      var remaining = rowCap
      var result: [SyncPendingTable] = []
      for table in tables {
        if remaining <= 0 { break }
        let cursor = cursors[table] ?? 0
        let rows = try readPendingRows(db, table: table, cursor: cursor, limit: remaining)
        if !rows.isEmpty {
          result.append(SyncPendingTable(table: table, rows: rows))
          remaining -= rows.count
        }
      }
      return result
    }
    return SyncPendingSnapshot(fenceTicket: ticket, tables: groups)
  }

  func commitAdvances(fenceTicket: Int64, advances: [SyncTable: Int64]) throws -> Bool {
    if advances.isEmpty { return true }
    let committed = try fence.write(ticket: fenceTicket) { () throws -> Bool in
      try databaseProvider().write { db in
        for (table, cursor) in advances {
          try db.execute(
            sql: """
              INSERT INTO sync_cursors (table_name, uploaded_seq) VALUES (?, ?)
              ON CONFLICT(table_name) DO UPDATE SET uploaded_seq = MAX(uploaded_seq, excluded.uploaded_seq)
              """,
            arguments: [table.cursorName, cursor]
          )
        }
      }
      return true
    }
    return committed ?? false
  }

  private func readCursors(_ db: Database) throws -> [SyncTable: Int64] {
    var cursors: [SyncTable: Int64] = [:]
    let rows = try Row.fetchAll(db, sql: "SELECT table_name, uploaded_seq FROM sync_cursors")
    for row in rows {
      let name: String = row[0]
      if let table = SyncTable.byCursorName[name] {
        cursors[table] = row[1]
      }
    }
    return cursors
  }

  private func countPending(_ db: Database, table: SyncTable, cursor: Int64) throws -> (Int, Int64) {
    let sql: String
    switch table {
    case .appSettings:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(key) + LENGTH(value_json) + 48), 0) FROM app_settings " +
        "WHERE sync_seq > ? AND key NOT LIKE 'maintenanceJob.%' AND key NOT IN ('syncWifiOnly', 'syncChoicePrompted')"
    case .boards:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(id) + LENGTH(name) + COALESCE(LENGTH(ble_id), 0) + 96), 0) FROM boards WHERE sync_seq > ?"
    case .boardSettings:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(board_id) + LENGTH(key) + LENGTH(value_json) + 64), 0) FROM board_settings WHERE sync_seq > ?"
    case .boardWarnings:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(board_id) + LENGTH(kind) + LENGTH(payload_json) + 128), 0) FROM board_warnings WHERE sync_seq > ?"
    case .alerts:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(board_id) + LENGTH(id) + LENGTH(spec) + 192), 0) FROM alerts WHERE sync_seq > ?"
    case .tuneProfiles:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(id) + LENGTH(board_id) + LENGTH(fields_json) + 160), 0) FROM tune_profiles WHERE sync_seq > ?"
    case .privacyZones:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(id) + LENGTH(name) + 160), 0) FROM privacy_zones WHERE sync_seq > ?"
    case .favorites:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(id) + COALESCE(LENGTH(name), 0) + 256), 0) FROM favorites WHERE sync_seq > ?"
    case .boardConfigSchemas:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(schema_hash) + LENGTH(raw_xml) + 64), 0) FROM board_config_schemas WHERE rowid > ?"
    case .boardConfigRevisions:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(uuid) + LENGTH(changes_json) + ((LENGTH(raw_config) * 4) / 3) + 192), 0) FROM board_config_revisions WHERE id > ?"
    case .accessories:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(accessory_id) + LENGTH(name) + LENGTH(capabilities_json) + 160), 0) FROM accessories WHERE sync_seq > ?"
    case .accessoryBrakeLight:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(accessory_id) + LENGTH(capability_id) + 112), 0) FROM accessory_brake_light WHERE sync_seq > ?"
    case .accessoryCapabilitySettings:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(accessory_id) + LENGTH(capability_id) + 112), 0) FROM accessory_capability_settings WHERE sync_seq > ?"
    case .accessoryGroundClearance:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(accessory_id) + LENGTH(capability_id) + 144), 0) FROM accessory_ground_clearance WHERE sync_seq > ?"
    case .vescFaultOccurrences:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(id) + LENGTH(board_id) + 160), 0) FROM vesc_fault_occurrences WHERE sync_seq > ?"
    case .vescFaultCaptures:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(occurrence_id) + LENGTH(board_id) + 144), 0) FROM vesc_fault_captures WHERE sync_seq > ?"
    case .vescFaultCaptureSamples:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(occurrence_id) + 256), 0) FROM vesc_fault_capture_samples WHERE id > ?"
    case .deleteActions:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(target) + COALESCE(LENGTH(board_id), 0) + COALESCE(LENGTH(entity_id), 0) + 96), 0) FROM sync_actions WHERE id > ?"
    default:
      return (0, 0)
    }
    guard let row = try Row.fetchOne(db, sql: sql, arguments: [cursor]) else { return (0, 0) }
    return (row[0], row[1])
  }

  private func readPendingRows(_ db: Database, table: SyncTable, cursor: Int64, limit: Int) throws -> [SyncPendingRow] {
    switch table {
    case .appSettings:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, key, value_json, updated_at FROM app_settings WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let key: String = row[1]
        if SyncActionLog.isLocalOnlyAppSetting(key) { return nil }
        let json = try SyncWire.appSetting(.init(key: key, valueJson: row[2], updatedAt: row[3]))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .boards:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, id, name, ble_id, created_at, updated_at, deleted_at FROM boards WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.board(.init(
          id: row[1],
          name: row[2],
          bleId: row[3],
          createdAt: row[4],
          updatedAt: row[5],
          deletedAt: row[6]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .boardSettings:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, board_id, key, value_json, updated_at FROM board_settings WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.boardSetting(.init(
          boardId: row[1],
          key: row[2],
          valueJson: row[3],
          updatedAt: row[4]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .boardWarnings:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, board_id, kind, severity, first_detected_at, last_detected_at, payload_json, updated_at FROM board_warnings WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.boardWarning(.init(
          boardId: row[1],
          kind: row[2],
          severity: row[3],
          firstDetectedAt: row[4],
          lastDetectedAt: row[5],
          payloadJson: row[6],
          updatedAt: row[7]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .alerts:
      return try fetchRows(
        db,
        sql: """
          SELECT sync_seq, board_id, id, control_id, threshold, threshold_max, threshold_kind, config_field_id,
            threshold_offset, threshold_max_offset, enabled, spec, repeat_every_seconds, created_at, updated_at
          FROM alerts WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?
          """,
        cursor: cursor,
        limit: limit
      ) { row in
        let enabledInt: Int64 = row[10]
        let json = try SyncWire.alert(.init(
          boardId: row[1],
          id: row[2],
          controlId: row[3],
          threshold: row[4],
          thresholdMax: row[5],
          thresholdKind: row[6],
          configFieldId: row[7],
          thresholdOffset: row[8],
          thresholdMaxOffset: row[9],
          enabled: enabledInt != 0,
          spec: row[11],
          repeatEverySeconds: row[12],
          createdAt: row[13],
          updatedAt: row[14]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .tuneProfiles:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, id, board_id, refloat_base_version, name, icon, color, fields_json, created_at, updated_at FROM tune_profiles WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.tuneProfile(.init(
          id: row[1],
          boardId: row[2],
          refloatBaseVersion: row[3],
          name: row[4],
          icon: row[5],
          color: row[6],
          fieldsJson: row[7],
          createdAt: row[8],
          updatedAt: row[9]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .privacyZones:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, id, preset, name, enabled, center_latitude_e7, center_longitude_e7, radius_meters, created_at, updated_at FROM privacy_zones WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let enabledInt: Int64 = row[4]
        let json = try SyncWire.privacyZone(.init(
          id: row[1],
          preset: row[2],
          name: row[3],
          enabled: enabledInt != 0,
          centerLatitudeE7: row[5],
          centerLongitudeE7: row[6],
          radiusMeters: row[7],
          createdAt: row[8],
          updatedAt: row[9]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .favorites:
      return try fetchRows(
        db,
        sql: """
          SELECT sync_seq, id, board_id, name, start_ms, end_ms, created_at, updated_at, sample_count, gps_point_count,
            distance_cm, moving_duration_ms, avg_speed_centi_kmh, max_speed_centi_kmh, battery_used_wh_milli
          FROM favorites WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?
          """,
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.favorite(.init(
          id: row[1],
          boardId: row[2],
          name: row[3],
          startMs: row[4],
          endMs: row[5],
          createdAt: row[6],
          updatedAt: row[7],
          sampleCount: row[8],
          gpsPointCount: row[9],
          distanceCm: row[10],
          movingDurationMs: row[11],
          avgSpeedCentiKmh: row[12],
          maxSpeedCentiKmh: row[13],
          batteryUsedWhMilli: row[14]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .boardConfigSchemas:
      return try fetchRows(
        db,
        sql: "SELECT rowid, schema_hash, raw_xml, created_at FROM board_config_schemas WHERE rowid > ? ORDER BY rowid ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.boardConfigSchema(.init(
          schemaHash: row[1],
          rawXml: row[2],
          createdAt: row[3]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .boardConfigRevisions:
      return try fetchRows(
        db,
        sql: """
          SELECT id, uuid, board_id, refloat_version, schema_hash, package_signature, raw_config, source,
            changes_json, tune_profile_id, created_at
          FROM board_config_revisions WHERE id > ? ORDER BY id ASC LIMIT ?
          """,
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.boardConfigRevision(.init(
          uuid: row[1],
          boardId: row[2],
          refloatVersion: row[3],
          schemaHash: row[4],
          packageSignature: row[5],
          rawConfig: row[6],
          source: row[7],
          changesJson: row[8],
          tuneProfileId: row[9],
          createdAt: row[10]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .accessories:
      return try fetchRows(
        db,
        sql: """
          SELECT sync_seq, accessory_id, name, firmware_version, protocol_version, device_id, capabilities_json,
            enrolled_at, last_connected_at, updated_at
          FROM accessories WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?
          """,
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.accessory(.init(
          accessoryId: row[1],
          name: row[2],
          firmwareVersion: row[3],
          protocolVersion: row[4],
          deviceId: row[5],
          capabilitiesJson: row[6],
          enrolledAt: row[7],
          lastConnectedAt: row[8],
          updatedAt: row[9]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .accessoryBrakeLight:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, accessory_id, capability_id, sensitivity, parked, updated_at FROM accessory_brake_light WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.accessoryBrakeLight(.init(
          accessoryId: row[1],
          capabilityId: row[2],
          sensitivity: row[3],
          parked: row[4],
          updatedAt: row[5]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .accessoryCapabilitySettings:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, accessory_id, capability_id, enabled, sampling_rate_hz, updated_at FROM accessory_capability_settings WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let enabledInt: Int64 = row[3]
        let json = try SyncWire.accessoryCapabilitySettings(.init(
          accessoryId: row[1],
          capabilityId: row[2],
          enabled: enabledInt != 0,
          samplingRateHz: row[4],
          updatedAt: row[5]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .accessoryGroundClearance:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, accessory_id, capability_id, near_cm, far_cm, direction, strength_percent, updated_at FROM accessory_ground_clearance WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.accessoryGroundClearance(.init(
          accessoryId: row[1],
          capabilityId: row[2],
          nearCm: row[3],
          farCm: row[4],
          direction: row[5],
          strengthPercent: row[6],
          updatedAt: row[7]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .vescFaultOccurrences:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, id, board_id, code, occurred_at, last_observed_at, cleared_at, dismissed, updated_at FROM vesc_fault_occurrences WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let dismissedInt: Int64 = row[7]
        let json = try SyncWire.vescFaultOccurrence(.init(
          id: row[1],
          boardId: row[2],
          code: row[3],
          occurredAtMs: row[4],
          lastObservedAtMs: row[5],
          clearedAtMs: row[6],
          dismissed: dismissedInt != 0,
          updatedAt: row[8]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .vescFaultCaptures:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, occurrence_id, board_id, started_at, opened_at, sample_count, updated_at FROM vesc_fault_captures WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.vescFaultCapture(.init(
          occurrenceId: row[1],
          boardId: row[2],
          startedAtMs: row[3],
          openedAtMs: row[4],
          sampleCount: row[5],
          updatedAt: row[6]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .vescFaultCaptureSamples:
      return try fetchRows(
        db,
        sql: """
          SELECT id, occurrence_id, captured_at, speed, duty_cycle, erpm, battery_voltage, battery_current,
            motor_current, temp_mosfet, temp_motor, pitch, roll, balance_pitch, adc1, adc2, state
          FROM vesc_fault_capture_samples WHERE id > ? ORDER BY id ASC LIMIT ?
          """,
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.vescFaultCaptureSample(.init(
          occurrenceId: row[1],
          capturedAtMs: row[2],
          speed: row[3],
          dutyCycle: row[4],
          erpm: row[5],
          batteryVoltage: row[6],
          batteryCurrent: row[7],
          motorCurrent: row[8],
          tempMosfet: row[9],
          tempMotor: row[10],
          pitch: row[11],
          roll: row[12],
          balancePitch: row[13],
          adc1: row[14],
          adc2: row[15],
          state: row[16]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .deleteActions:
      return try fetchRows(
        db,
        sql: "SELECT id, target, board_id, entity_id, scope, start_ms, end_ms, deleted_at FROM sync_actions WHERE id > ? ORDER BY id ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.deleteAction(.init(
          target: row[1],
          boardId: row[2],
          entityId: row[3],
          scope: row[4],
          startMs: row[5],
          endMs: row[6],
          deletedAt: row[7]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    default:
      return []
    }
  }

  private func fetchRows(
    _ db: Database,
    sql: String,
    cursor: Int64,
    limit: Int,
    mapper: (Row) throws -> SyncPendingRow?
  ) throws -> [SyncPendingRow] {
    let rows = try Row.fetchAll(db, sql: sql, arguments: [cursor, limit])
    return try rows.compactMap(mapper)
  }
}
