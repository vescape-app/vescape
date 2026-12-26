import Foundation

struct LegalPolicySpeeds: Equatable {
  let warningSpeedKmh: Double
  let limitSpeedKmh: Double
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LegalPolicyDocument.kt `LegalPolicyDocument`
/// @parity /modules/vescape-core/src/index.ts `LegalPolicyDocument`
struct LegalPolicyDocument: Equatable {
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LegalPolicyDocument.kt `DEFAULT_WARNING_MARGIN_KMH`
  private static let defaultWarningMarginKmh = 5.0

  static let empty = LegalPolicyDocument(version: nil, json: #"{"policies":[]}"#, speedsByCode: [:])

  let version: String?
  let json: String
  private let speedsByCode: [String: LegalPolicySpeeds]

  var countryCodesWithSpeeds: Set<String> { Set(speedsByCode.keys) }

  func speeds(countryCode: String) -> LegalPolicySpeeds? {
    speedsByCode[countryCode.trimmingCharacters(in: .whitespaces).uppercased()]
  }

  static func parse(_ json: String) -> LegalPolicyDocument? {
    // intentional-suppression: a malformed document is a failed download, which keeps the known one
    guard let root = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any],
          let version = root["version"] as? String,
          let rows = root["policies"] as? [[String: Any]]
    else { return nil }
    var speedsByCode: [String: LegalPolicySpeeds] = [:]
    for row in rows {
      guard let code = row["code"] as? String else { return nil }
      speedsByCode[code] = speeds(row)
    }
    return LegalPolicyDocument(version: version, json: json, speedsByCode: speedsByCode)
  }

  private static func speeds(_ row: [String: Any]) -> LegalPolicySpeeds? {
    guard let limit = speedKmh(row["legalSpeedKmh"]) ?? speedKmh(row["referenceSpeedKmh"]) else { return nil }
    let warning = speedKmh(row["warningSpeedKmh"]) ?? (limit - defaultWarningMarginKmh)
    return warning > 0 ? LegalPolicySpeeds(warningSpeedKmh: warning, limitSpeedKmh: limit) : nil
  }

  private static func speedKmh(_ value: Any?) -> Double? {
    (value as? Double).flatMap { $0 > 0 ? $0 : nil }
  }
}
