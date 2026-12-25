import Foundation
import GRDB

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPullPage.kt `SyncPullKind`
enum SyncPullKind: Sendable {
  case text, long, double, bool, base64, boardKey
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPullPage.kt `SyncPullColumn`
struct SyncPullColumn: Sendable {
  let wire: String
  let kind: SyncPullKind
  let nullable: Bool
  let column: String
  let pulled: Bool
  let update: String?
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPullPage.kt `SyncPullWrite`
enum SyncPullWrite: Sendable {
  case upsert, ignore, dedupe
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPullPage.kt `SyncPullTableSpec`
struct SyncPullTableSpec: Sendable {
  let table: SyncTable
  let write: SyncPullWrite
  let keys: [String]
  let columns: [SyncPullColumn]

  var sqlTable: String { table.cursorName }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPullPage.kt `SyncPullDelete`
struct SyncPullDelete: Equatable {
  let target: String
  let boardId: String?
  let entityId: String?
  let scope: String?
  let startMs: Int64?
  let endMs: Int64?
  let deletedAt: Int64
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPullPage.kt `SyncPullPage`
struct SyncPullPage {
  let tier: SyncTier
  let nextSeq: Int64
  let hasMore: Bool
  let rows: [SyncTable: [[DatabaseValue]]]
  let deletes: [SyncPullDelete]
  let chunkBase: Bool

  static func parse(_ body: String) -> SyncPullPage? {
    guard let data = body.data(using: .utf8),
          // intentional-suppression: an undecodable page maps to nil so the caller treats it as a protocol mismatch
          let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    else { return nil }
    return decode(root)
  }

  private static func decode(_ root: [String: Any]) -> SyncPullPage? {
    guard let tierWire = root["tier"] as? String, let tier = SyncTier.byWire[tierWire],
          let nextSeq = long(root["nextSeq"]), nextSeq >= 0,
          let hasMoreNumber = root["hasMore"] as? NSNumber, isBool(hasMoreNumber),
          let rowsObject = root["rows"] as? [String: Any]
    else { return nil }
    var rows: [SyncTable: [[DatabaseValue]]] = [:]
    var deletes: [SyncPullDelete] = []
    for (key, value) in rowsObject {
      guard let table = SyncTable.byWire[key] else { continue }
      guard let items = value as? [Any] else { return nil }
      let objects = items.compactMap { $0 as? [String: Any] }
      guard objects.count == items.count else { return nil }
      if table == .deleteActions {
        let current = objects.filter { ($0["target"] as? String).map(SYNC_ACTION_TARGETS.contains) ?? true }
        let decoded = current.compactMap { decodeDelete(tier, $0) }
        guard decoded.count == current.count else { return nil }
        deletes = decoded
        continue
      }
      guard table.tier == tier else { return nil }
      guard let spec = SYNC_PULL_SPECS_BY_TABLE[table] else { continue }
      let decoded = objects.compactMap { decodeRow(spec, $0) }
      guard decoded.count == objects.count else { return nil }
      rows[table] = decoded
    }
    return SyncPullPage(
      tier: tier, nextSeq: nextSeq, hasMore: hasMoreNumber.boolValue, rows: rows, deletes: deletes,
      chunkBase: SyncAccepted.isTrue(root["chunkBase"])
    )
  }

  private static func decodeRow(_ spec: SyncPullTableSpec, _ object: [String: Any]) -> [DatabaseValue]? {
    var values: [DatabaseValue] = []
    for column in spec.columns {
      let raw = object[column.wire]
      if raw == nil || raw is NSNull {
        guard column.nullable else { return nil }
        values.append(.null)
      } else {
        guard let value = value(column.kind, raw) else { return nil }
        values.append(value)
      }
    }
    return values
  }

  private static func value(_ kind: SyncPullKind, _ raw: Any?) -> DatabaseValue? {
    switch kind {
    case .text, .boardKey:
      return (raw as? String)?.databaseValue
    case .long:
      return long(raw)?.databaseValue
    case .double:
      guard let number = raw as? NSNumber, !isBool(number), number.doubleValue.isFinite else { return nil }
      return number.doubleValue.databaseValue
    case .bool:
      guard let number = raw as? NSNumber, isBool(number) else { return nil }
      return Int64(number.boolValue ? 1 : 0).databaseValue
    case .base64:
      return (raw as? String).flatMap { Data(base64Encoded: $0) }?.databaseValue
    }
  }

  private static func isBool(_ number: NSNumber) -> Bool {
    CFGetTypeID(number) == CFBooleanGetTypeID()
  }

  private static func long(_ raw: Any?) -> Int64? {
    guard let number = raw as? NSNumber, !isBool(number) else { return nil }
    let doubleValue = number.doubleValue
    guard doubleValue.isFinite, doubleValue.truncatingRemainder(dividingBy: 1.0) == 0.0 else { return nil }
    let value = number.int64Value
    guard Double(value) == doubleValue, value >= -MAX_SYNC_WIRE_MS, value <= MAX_SYNC_WIRE_MS else { return nil }
    return value
  }

  private static func text(_ object: [String: Any], _ field: String) -> String? {
    guard let value = object[field] as? String, !value.isEmpty, value.count <= MAX_SYNC_KEY_LENGTH else { return nil }
    return value
  }

  private static func decodeDelete(_ tier: SyncTier, _ object: [String: Any]) -> SyncPullDelete? {
    guard let target = object["target"] as? String,
          syncActionTier(target) == tier,
          let deletedAt = long(object["deletedAt"]), deletedAt >= 0
    else { return nil }
    func entity(_ boardField: String?, _ entityField: String?) -> SyncPullDelete? {
      var boardId: String?
      var entityId: String?
      if let boardField {
        guard let value = text(object, boardField) else { return nil }
        boardId = value
      }
      if let entityField {
        guard let value = text(object, entityField) else { return nil }
        entityId = value
      }
      return SyncPullDelete(
        target: target, boardId: boardId, entityId: entityId, scope: nil, startMs: nil, endMs: nil, deletedAt: deletedAt
      )
    }
    switch target {
    case "appSetting": return entity(nil, "key")
    case "board": return entity("id", nil)
    case "boardSetting": return entity("boardId", "key")
    case "boardWarning": return entity("boardId", "kind")
    case "alert": return entity("boardId", "id")
    case "tuneProfile", "place", "favorite": return entity(nil, "id")
    case "accessory": return entity(nil, "accessoryId")
    case "accessoryGroundClearance": return entity("accessoryId", "capabilityId")
    case "telemetryRange":
      guard let scope = object["scope"] as? String else { return nil }
      var boardId: String?
      switch scope {
      case "board":
        guard let value = text(object, "boardId") else { return nil }
        boardId = value
      case "unowned", "all":
        boardId = nil
      default:
        return nil
      }
      guard let startMs = long(object["startMs"]), startMs >= 0,
            let endMs = long(object["endMs"]), endMs >= startMs
      else { return nil }
      return SyncPullDelete(
        target: target, boardId: boardId, entityId: nil, scope: scope, startMs: startMs, endMs: endMs, deletedAt: deletedAt
      )
    default:
      return nil
    }
  }
}

private func snakeCase(_ wire: String) -> String {
  wire.reduce(into: "") { out, ch in
    if ch.isUppercase {
      out.append("_")
      out.append(contentsOf: ch.lowercased())
    } else {
      out.append(ch)
    }
  }
}

private func col(
  _ wire: String,
  _ kind: SyncPullKind,
  nullable: Bool = false,
  column: String? = nil,
  pulled: Bool = true,
  update: String? = nil
) -> SyncPullColumn {
  SyncPullColumn(wire: wire, kind: kind, nullable: nullable, column: column ?? snakeCase(wire), pulled: pulled, update: update)
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPullPage.kt `minuteChunkSpec`
private func minuteChunkSpec(_ table: SyncTable) -> SyncPullTableSpec {
  SyncPullTableSpec(
    table: table, write: .upsert, keys: ["board_key", "minute_start_ms"],
    columns: [
      col("boardId", .boardKey, column: "board_key"), col("minuteStartMs", .long), col("codecVersion", .long),
      col("sampleCount", .long), col("firstAtMs", .long), col("lastAtMs", .long), col("payload", .base64),
      col("updatedAt", .long),
    ]
  )
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPullPage.kt `SYNC_PULL_SPECS`
let SYNC_PULL_SPECS: [SyncPullTableSpec] = [
  SyncPullTableSpec(
    table: .boards, write: .upsert, keys: ["id"],
    columns: [
      col("id", .text), col("name", .text), col("bleId", .text, nullable: true, pulled: false),
      col("createdAt", .long), col("updatedAt", .long),
      col(
        "deletedAt", .long, nullable: true,
        update: "CASE WHEN boards.updated_at = 0 THEN excluded.deleted_at ELSE COALESCE(excluded.deleted_at, boards.deleted_at) END"
      ),
    ]
  ),
  SyncPullTableSpec(
    table: .appSettings, write: .upsert, keys: ["key"],
    columns: [col("key", .text), col("valueJson", .text), col("updatedAt", .long)]
  ),
  SyncPullTableSpec(
    table: .boardSettings, write: .upsert, keys: ["board_id", "key"],
    columns: [col("boardId", .text), col("key", .text), col("valueJson", .text), col("updatedAt", .long)]
  ),
  SyncPullTableSpec(
    table: .boardWarnings, write: .upsert, keys: ["board_id", "kind"],
    columns: [
      col("boardId", .text), col("kind", .text), col("severity", .text), col("firstDetectedAt", .long),
      col("lastDetectedAt", .long), col("payloadJson", .text), col("updatedAt", .long),
    ]
  ),
  SyncPullTableSpec(
    table: .alerts, write: .upsert, keys: ["board_id", "id"],
    columns: [
      col("boardId", .text), col("id", .text), col("controlId", .text), col("threshold", .double),
      col("thresholdMax", .double, nullable: true), col("thresholdKind", .text), col("configFieldId", .text, nullable: true),
      col("thresholdOffset", .double, nullable: true), col("thresholdMaxOffset", .double, nullable: true), col("enabled", .bool),
      col("spec", .text), col("repeatEverySeconds", .long, nullable: true), col("createdAt", .long), col("updatedAt", .long),
    ]
  ),
  SyncPullTableSpec(
    table: .tuneProfiles, write: .upsert, keys: ["id"],
    columns: [
      col("id", .text), col("boardId", .text), col("refloatBaseVersion", .text), col("name", .text), col("icon", .text),
      col("color", .text), col("fieldsJson", .text), col("createdAt", .long), col("updatedAt", .long),
    ]
  ),
  SyncPullTableSpec(
    table: .boardConfigSchemas, write: .ignore, keys: ["schema_hash"],
    columns: [col("schemaHash", .text), col("rawXml", .text), col("createdAt", .long)]
  ),
  SyncPullTableSpec(
    table: .boardConfigRevisions, write: .ignore, keys: ["uuid"],
    columns: [
      col("id", .text, column: "uuid"), col("boardId", .text), col("refloatVersion", .text), col("schemaHash", .text),
      col("packageSignature", .long), col("rawConfig", .base64), col("source", .text), col("changesJson", .text),
      col("tuneProfileId", .text, nullable: true), col("createdAt", .long),
    ]
  ),
  SyncPullTableSpec(
    table: .accessories, write: .upsert, keys: ["accessory_id"],
    columns: [
      col("accessoryId", .text), col("name", .text), col("firmwareVersion", .text), col("protocolVersion", .long, nullable: true),
      col("deviceId", .text, nullable: true, pulled: false), col("capabilitiesJson", .text), col("enrolledAt", .long),
      col("lastConnectedAt", .long, nullable: true), col("updatedAt", .long),
    ]
  ),
  SyncPullTableSpec(
    table: .accessoryBrakeLight, write: .upsert, keys: ["accessory_id", "capability_id"],
    columns: [
      col("accessoryId", .text), col("capabilityId", .text), col("sensitivity", .long), col("parked", .text),
      col("updatedAt", .long),
    ]
  ),
  SyncPullTableSpec(
    table: .accessoryCapabilitySettings, write: .upsert, keys: ["accessory_id", "capability_id"],
    columns: [
      col("accessoryId", .text), col("capabilityId", .text), col("enabled", .bool),
      col("samplingRateHz", .double, nullable: true), col("updatedAt", .long),
    ]
  ),
  SyncPullTableSpec(
    table: .accessoryGroundClearance, write: .upsert, keys: ["accessory_id", "capability_id"],
    columns: [
      col("accessoryId", .text), col("capabilityId", .text), col("nearCm", .double), col("farCm", .double),
      col("direction", .text), col("strengthPercent", .long), col("updatedAt", .long),
    ]
  ),
  SyncPullTableSpec(
    table: .places, write: .upsert, keys: ["id"],
    columns: [
      col("id", .text), col("preset", .text), col("name", .text), col("icon", .text),
      col("centerLatitudeE7", .long), col("centerLongitudeE7", .long),
      col("privacyZoneEnabled", .bool), col("privacyRadiusMeters", .long),
      col("createdAt", .long), col("updatedAt", .long),
    ]
  ),
  SyncPullTableSpec(
    table: .favorites, write: .upsert, keys: ["id"],
    columns: [
      col("id", .text), col("boardId", .text, nullable: true), col("name", .text, nullable: true), col("startMs", .long),
      col("endMs", .long), col("createdAt", .long), col("updatedAt", .long), col("sampleCount", .long),
      col("gpsPointCount", .long), col("distanceCm", .long, nullable: true), col("movingDurationMs", .long),
      col("avgSpeedCentiKmh", .long), col("maxSpeedCentiKmh", .long), col("batteryUsedWhMilli", .long),
    ]
  ),
  minuteChunkSpec(.telemetryChunks),
  minuteChunkSpec(.rideTrackChunks),
  SyncPullTableSpec(
    table: .rideTrackPoints, write: .dedupe, keys: ["board_key", "fix_at_ms"],
    columns: [
      col("boardId", .boardKey, column: "board_key"), col("fixAtMs", .long), col("latitudeE7", .long),
      col("longitudeE7", .long), col("accuracyCm", .long, nullable: true), col("gpsSpeedCentiMps", .long, nullable: true),
      col("bearingCentiDeg", .long, nullable: true), col("altitudeCm", .long, nullable: true),
    ]
  ),
  SyncPullTableSpec(
    table: .telemetryMinuteBuckets, write: .upsert, keys: ["bucket_start_ms", "board_id"],
    columns: [
      col("boardId", .text), col("bucketStartMs", .long), col("updatedAt", .long), col("sampleCount", .long),
      col("firstSampleAtMs", .long), col("lastSampleAtMs", .long), col("sumAbsSpeedCentiKmh", .long),
      col("movingSpeedSampleCount", .long, nullable: true), col("sumMovingAbsSpeedCentiKmh", .long, nullable: true),
      col("maxAbsSpeedCentiKmh", .long), col("minBatteryVoltageMv", .long, nullable: true), col("maxMotorCurrentAbsMa", .long),
      col("maxBatteryCurrentAbsMa", .long), col("batteryUsedWhMilli", .long), col("batteryRegenWhMilli", .long),
      col("maxDutyAbsPermille", .long), col("firstOdometerCm", .long, nullable: true), col("lastOdometerCm", .long, nullable: true),
      col("gpsPointCount", .long), col("preciseGpsPointCount", .long), col("gpsDistanceCm", .long),
      col("maxGpsSpeedCentiMps", .long, nullable: true), col("maxTempMosfetDeciC", .long, nullable: true),
      col("maxTempMotorDeciC", .long, nullable: true), col("firstLatitudeE7", .long, nullable: true),
      col("firstLongitudeE7", .long, nullable: true), col("firstMovingAtMs", .long, nullable: true),
      col("lastMovingAtMs", .long, nullable: true), col("routePreview", .text, nullable: true),
    ]
  ),
  SyncPullTableSpec(
    table: .telemetryMarkers, write: .dedupe, keys: ["occurred_at_ms", "type", "board_id", "message", "gap_ms"],
    columns: [
      col("occurredAtMs", .long), col("elapsedRealtimeMs", .long), col("type", .text), col("boardId", .text, nullable: true),
      col("message", .text, nullable: true), col("gapMs", .long, nullable: true),
    ]
  ),
  SyncPullTableSpec(
    table: .vescFaultOccurrences, write: .upsert, keys: ["id"],
    columns: [
      col("id", .text), col("boardId", .text), col("code", .long), col("occurredAtMs", .long, column: "occurred_at"),
      col(
        "lastObservedAtMs", .long, column: "last_observed_at",
        update: "MAX(vesc_fault_occurrences.last_observed_at, excluded.last_observed_at)"
      ),
      col(
        "clearedAtMs", .long, nullable: true, column: "cleared_at",
        update: "COALESCE(MIN(vesc_fault_occurrences.cleared_at, excluded.cleared_at), "
          + "vesc_fault_occurrences.cleared_at, excluded.cleared_at)"
      ),
      col("dismissed", .bool), col("updatedAt", .long),
    ]
  ),
  SyncPullTableSpec(
    table: .vescFaultCaptures, write: .upsert, keys: ["occurrence_id"],
    columns: [
      col("occurrenceId", .text), col("boardId", .text), col("startedAtMs", .long, column: "started_at"),
      col("openedAtMs", .long, column: "opened_at"), col("sampleCount", .long), col("updatedAt", .long),
    ]
  ),
  SyncPullTableSpec(
    table: .vescFaultCaptureSamples, write: .dedupe, keys: ["occurrence_id", "captured_at"],
    columns: [
      col("occurrenceId", .text), col("capturedAtMs", .long, column: "captured_at"), col("speed", .double, nullable: true),
      col("dutyCycle", .double, nullable: true), col("erpm", .double, nullable: true), col("batteryVoltage", .double, nullable: true),
      col("batteryCurrent", .double, nullable: true), col("motorCurrent", .double, nullable: true),
      col("tempMosfet", .double, nullable: true), col("tempMotor", .double, nullable: true), col("pitch", .double, nullable: true),
      col("roll", .double, nullable: true), col("balancePitch", .double, nullable: true), col("adc1", .double, nullable: true),
      col("adc2", .double, nullable: true), col("state", .long, nullable: true),
    ]
  ),
]

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPullPage.kt `SYNC_PULL_SPECS_BY_TABLE`
let SYNC_PULL_SPECS_BY_TABLE: [SyncTable: SyncPullTableSpec] =
  Dictionary(uniqueKeysWithValues: SYNC_PULL_SPECS.map { ($0.table, $0) })

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPullPage.kt `syncPullReadable`
func syncPullReadable(_ tier: SyncTier) -> [String] {
  SYNC_PULL_SPECS.map(\.table).filter { $0.tier == tier }.map(\.wire)
    + SYNC_ACTION_TARGETS.filter { syncActionTier($0) == tier }.map { "delete:\($0)" }
}
