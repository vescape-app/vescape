import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/config/RefloatFieldOverlay.kt `RefloatFieldRisk`
/// @parity /src/modules/board/lib/refloatFieldOverlay.ts `RefloatFieldRisk`
enum RefloatFieldRisk: String, Decodable, Equatable {
  case risky
  case `internal`
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/config/RefloatFieldOverlay.kt `RefloatFieldOverlayEntry`
struct RefloatFieldOverlayEntry: Equatable {
  let hardMin: Double?
  let hardMax: Double?
  let risk: RefloatFieldRisk?
  let hidden: Bool

  init(hardMin: Double? = nil, hardMax: Double? = nil, risk: RefloatFieldRisk? = nil, hidden: Bool = false) {
    self.hardMin = hardMin
    self.hardMax = hardMax
    self.risk = risk
    self.hidden = hidden
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/config/RefloatFieldOverlay.kt
/// @parity /src/modules/board/lib/refloatFieldOverlay.ts
final class RefloatFieldOverlay {
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/config/RefloatFieldOverlay.kt `TUNE_SUBGROUP_NAMES`
  /// @parity /src/modules/board/lib/refloatFieldOverlay.ts `TUNE_SUBGROUP_NAMES`
  static let tuneSubgroupNames: Set<String> = ["Tune", "Tune Modifiers", "ATR"]

  let entries: [String: RefloatFieldOverlayEntry]

  init(entries: [String: RefloatFieldOverlayEntry]) {
    self.entries = entries
  }

  func entry(_ fieldId: String) -> RefloatFieldOverlayEntry? {
    entries[fieldId]
  }

  func isInternal(_ fieldId: String) -> Bool {
    entries[fieldId]?.risk == .internal
  }

  func isHidden(_ fieldId: String) -> Bool {
    entries[fieldId]?.hidden == true
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/config/RefloatFieldOverlay.kt `tuneFieldIds`
  /// @parity /src/modules/board/lib/refloatFieldOverlay.ts `tuneFieldIdsFromSchema`
  func tuneFieldIds(_ schema: RefloatConfigSchema?) -> Set<String> {
    guard let schema else { return [] }
    let validIds = Set(schema.fields.map(\.id))
    var ids = Set<String>()
    for group in schema.groups {
      for subgroup in group.subgroups {
        guard Self.tuneSubgroupNames.contains(subgroup.name) else { continue }
        for item in subgroup.items {
          guard case .field(let fieldId) = item else { continue }
          guard validIds.contains(fieldId), !isHidden(fieldId) else { continue }
          ids.insert(fieldId)
        }
      }
    }
    return ids
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/config/RefloatFieldOverlay.kt `tuneFields`
  /// @parity /src/modules/tune/store/tuneProfileHelpers.ts `fieldsFromBoardConfig`
  func tuneFields(_ values: [String: Any], schema: RefloatConfigSchema?) -> [String: Any] {
    let tuneIds = tuneFieldIds(schema)
    guard !tuneIds.isEmpty else { return values }
    return values.filter { tuneIds.contains($0.key) }
  }

  static let empty = RefloatFieldOverlay(entries: [:])

  static let shared: RefloatFieldOverlay = {
    do {
      return try loadBundled()
    } catch {
      preconditionFailure("Failed to load bundled refloat-field-overlay.json: \(error)")
    }
  }()

  private struct RawCatalog: Decodable {
    struct RawRange: Decodable {
      let min: Double?
      let max: Double?
    }
    struct RawEntry: Decodable {
      let hardLimit: RawRange?
      let risk: String?
      let hidden: Bool?
    }
    let fields: [String: RawEntry]?
  }

  private enum OverlayError: Error {
    case missingResource
  }

  private static func loadBundled() throws -> RefloatFieldOverlay {
    #if SWIFT_PACKAGE
    let bundle = Bundle.module
    #else
    let module = Bundle(for: RefloatFieldOverlay.self)
    let bundle = module.url(forResource: "VescapeCoreAssets", withExtension: "bundle").flatMap(Bundle.init(url:)) ?? module
    #endif
    guard let url = bundle.url(forResource: "refloat-field-overlay", withExtension: "json") else {
      throw OverlayError.missingResource
    }
    return try parse(Data(contentsOf: url))
  }

  static func parse(_ data: Data) throws -> RefloatFieldOverlay {
    let raw = try JSONDecoder().decode(RawCatalog.self, from: data)
    guard let fields = raw.fields else { return .empty }
    var result: [String: RefloatFieldOverlayEntry] = [:]
    for (fieldId, entry) in fields {
      let hardMin = entry.hardLimit?.min.flatMap { $0.isFinite ? $0 : nil }
      let hardMax = entry.hardLimit?.max.flatMap { $0.isFinite ? $0 : nil }
      let risk = entry.risk.flatMap(RefloatFieldRisk.init(rawValue:))
      let hidden = entry.hidden ?? false
      if hardMin != nil || hardMax != nil || risk != nil || hidden {
        result[fieldId] = RefloatFieldOverlayEntry(
          hardMin: hardMin,
          hardMax: hardMax,
          risk: risk,
          hidden: hidden
        )
      }
    }
    return RefloatFieldOverlay(entries: result)
  }
}
