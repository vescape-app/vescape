import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigChangeNotice.kt `BoardConfigRevisionSource`
/// @parity /modules/vescape-core/src/index.ts `BoardConfigRevisionSource`
public enum BoardConfigRevisionSource: String, Codable, Equatable {
  case app
  case external
  case revert
  case `import`
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigChangeNotice.kt `BoardConfigChangeDiff`
/// @parity /modules/vescape-core/src/index.ts `BoardConfigChangeDiff`
public struct BoardConfigChangeDiff: Codable, Equatable {
  public let fieldId: String
  public let label: String
  public let unit: String?
  public let oldValue: ConfigNoticeValue?
  public let newValue: ConfigNoticeValue?

  public init(
    fieldId: String,
    label: String,
    unit: String?,
    oldValue: ConfigNoticeValue?,
    newValue: ConfigNoticeValue?
  ) {
    self.fieldId = fieldId
    self.label = label
    self.unit = unit
    self.oldValue = oldValue
    self.newValue = newValue
  }
}

public enum ConfigNoticeValue: Codable, Equatable {
  case number(Double), bool(Bool)

  public init?(_ value: Any?) {
    if let v = value as? Bool {
      self = .bool(v)
    } else if let v = value as? Double {
      self = .number(v)
    } else {
      return nil
    }
  }

  public func toBridge() -> Any {
    switch self {
    case .number(let v): return v
    case .bool(let v): return v
    }
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigChangeNotice.kt `BoardConfigChangeNotice`
public struct BoardConfigChangeNotice: Equatable {
  public let boardId: String
  public let detectedAtMs: Int64
  public let diffs: [BoardConfigChangeDiff]

  public init(boardId: String, detectedAtMs: Int64, diffs: [BoardConfigChangeDiff]) {
    self.boardId = boardId
    self.detectedAtMs = detectedAtMs
    self.diffs = diffs
  }

  public func toMap() -> [String: Any] {
    [
      "boardId": boardId,
      "detectedAtMs": detectedAtMs,
      "diffs": diffs.map {
        [
          "fieldId": $0.fieldId,
          "label": $0.label,
          "unit": $0.unit,
          "oldValue": $0.oldValue?.toBridge(),
          "newValue": $0.newValue?.toBridge(),
        ] as [String: Any?]
      },
    ]
  }

  public func diffsJson() -> String { String(data: try! JSONEncoder().encode(diffs), encoding: .utf8)! }

  public static func from(boardId: String, detectedAtMs: Int64, diffsJson: String) throws -> Self {
    guard let data = diffsJson.data(using: .utf8) else {
      throw DecodingError.dataCorrupted(.init(codingPath: [], debugDescription: "Notice is not UTF-8"))
    }
    return .init(
      boardId: boardId,
      detectedAtMs: detectedAtMs,
      diffs: try JSONDecoder().decode([BoardConfigChangeDiff].self, from: data)
    )
  }

  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigChangeNotice.kt `IGNORED_FIELDS_SETTING_KEY`
  public static let ignoredFieldsSettingKey = "ignoredConfigChangeFields"

  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigChangeNotice.kt `VOLATILE_FIELDS`
  public static let volatileFields: Set<String> = [
    "foc_offsets_current[0]",
    "foc_offsets_current[1]",
    "foc_offsets_current[2]",
    "foc_offsets_voltage[0]",
    "foc_offsets_voltage[1]",
    "foc_offsets_voltage[2]",
    "foc_offsets_voltage_undriven[0]",
    "foc_offsets_voltage_undriven[1]",
    "foc_offsets_voltage_undriven[2]",
    BoardConfigFlagField.ledsOn.id,
    BoardConfigFlagField.headlightsOn.id,
  ]

  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigChangeNotice.kt `NUMBER_TOLERANCE`
  public static let numberTolerance = 1e-6

  private static func normalizeForField(_ value: ConfigNoticeValue?, _ field: RefloatConfigSchemaField?) -> ConfigNoticeValue? {
    guard field?.type == .bool, let value else { return value }
    switch value {
    case .bool: return value
    case .number(0): return .bool(false)
    case .number(1): return .bool(true)
    case .number: return value
    }
  }

  public static func changed(_ a: ConfigNoticeValue?, _ b: ConfigNoticeValue?) -> Bool {
    if case .number(let x) = a, case .number(let y) = b {
      return abs(x - y) > numberTolerance * max(1, max(abs(x), abs(y)))
    }
    return a != b
  }

  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigChangeNotice.kt `mergeDiffs`
  public static func mergeDiffs(
    previous: [BoardConfigChangeDiff],
    incoming: [BoardConfigChangeDiff]
  ) -> [BoardConfigChangeDiff] {
    var order: [String] = []
    var byId: [String: BoardConfigChangeDiff] = [:]
    for diff in previous + incoming {
      if byId[diff.fieldId] == nil { order.append(diff.fieldId) }
      byId[diff.fieldId] = diff
    }
    return order.compactMap { byId[$0] }
  }

  public static func diff(
    old: [String: Any],
    new: [String: Any],
    schema: RefloatConfigSchema?,
    ignoredFields: Set<String> = []
  ) -> [BoardConfigChangeDiff] {
    let metadata = Dictionary(uniqueKeysWithValues: (schema?.fields ?? []).map { ($0.id, $0) })
    return Set(old.keys).union(new.keys).sorted().compactMap { id in
      guard !ignoredFields.contains(id) else { return nil }
      let field = metadata[id]
      let a = normalizeForField(ConfigNoticeValue(old[id]), field)
      let b = normalizeForField(ConfigNoticeValue(new[id]), field)
      guard changed(a, b) else { return nil }
      return .init(fieldId: id, label: field?.label ?? id, unit: field?.unit, oldValue: a, newValue: b)
    }
  }

  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigChangeNotice.kt `decodeIgnoredFields`
  public static func decodeIgnoredFields(_ json: String?, onInvalid: ((Error) -> Void)? = nil) -> [String] {
    guard let json, !json.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return [] }
    guard let data = json.data(using: .utf8) else {
      onInvalid?(DecodingError.dataCorrupted(.init(codingPath: [], debugDescription: "Ignored fields setting is not UTF-8")))
      return []
    }
    let decoded: Any
    do {
      decoded = try JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])
    } catch {
      onInvalid?(error)
      return []
    }
    guard let raw = decoded as? [Any] else {
      onInvalid?(DecodingError.typeMismatch([String].self, .init(codingPath: [], debugDescription: "Ignored fields setting is not a JSON array")))
      return []
    }
    var seen = Set<String>()
    return raw.compactMap { $0 as? String }.filter { !$0.isEmpty && seen.insert($0).inserted }
  }

  public static func filterDiffs(
    _ diffs: [BoardConfigChangeDiff],
    excludedFields: Set<String>
  ) -> [BoardConfigChangeDiff] {
    diffs.filter { !excludedFields.contains($0.fieldId) }
  }
}
