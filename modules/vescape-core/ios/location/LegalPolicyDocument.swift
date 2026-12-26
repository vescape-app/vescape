import Foundation

struct LegalPolicySpeeds: Equatable {
  let warningSpeedKmh: Double
  let limitSpeedKmh: Double
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LegalPolicyDocument.kt `LegalPolicyDetails`
/// @parity /modules/vescape-core/src/index.ts `LegalPolicyDetails`
struct LegalPolicyDetails: Equatable {
  let vehicleScope: String
  let `where`: String
  let equipment: String
  let insurance: String
  let notes: String

  func toMap() -> [String: Any?] {
    [
      "vehicleScope": vehicleScope,
      "where": `where`,
      "equipment": equipment,
      "insurance": insurance,
      "notes": notes,
    ]
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LegalPolicyDocument.kt `LegalPolicy`
/// @parity /modules/vescape-core/src/index.ts `LegalPolicy`
struct LegalPolicy: Equatable {
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LegalPolicyDocument.kt `DEFAULT_WARNING_MARGIN_KMH`
  private static let defaultWarningMarginKmh = 5.0

  let name: String
  let code: String
  let alpha3: String
  let legalSpeedKmh: Double?
  let warningSpeedKmh: Double?
  let referenceSpeedKmh: Double?
  let status: String
  let confidence: String
  let labelCoordinate: [Double]
  let speedLimitBasis: String
  let warningText: String?
  let sourceUrl: String
  let checkedAt: String
  let details: LegalPolicyDetails

  var limitSpeedKmh: Double? { legalSpeedKmh ?? referenceSpeedKmh }

  var speeds: LegalPolicySpeeds? {
    guard let limit = limitSpeedKmh else { return nil }
    let warning = warningSpeedKmh ?? (limit - Self.defaultWarningMarginKmh)
    guard warning > 0 else { return nil }
    return LegalPolicySpeeds(warningSpeedKmh: warning, limitSpeedKmh: limit)
  }

  func toMap() -> [String: Any?] {
    [
      "name": name,
      "code": code,
      "alpha3": alpha3,
      "legalSpeedKmh": legalSpeedKmh,
      "warningSpeedKmh": warningSpeedKmh,
      "referenceSpeedKmh": referenceSpeedKmh,
      "status": status,
      "confidence": confidence,
      "labelCoordinate": labelCoordinate,
      "speedLimitBasis": speedLimitBasis,
      "warningText": warningText,
      "sourceUrl": sourceUrl,
      "checkedAt": checkedAt,
      "details": details.toMap(),
    ]
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LegalPolicyDocument.kt `LegalPolicyDocument`
/// @parity /modules/vescape-core/src/index.ts `LegalPolicyDocument`
struct LegalPolicyDocument: Equatable {
  static let empty = LegalPolicyDocument(revision: 0, policies: [])

  let revision: Int64
  let policies: [LegalPolicy]
  private let speedsByCode: [String: LegalPolicySpeeds]

  init(revision: Int64, policies: [LegalPolicy]) {
    self.revision = revision
    self.policies = policies
    speedsByCode = policies.reduce(into: [:]) { $0[$1.code] = $1.speeds }
  }

  var countryCodesWithSpeeds: Set<String> { Set(speedsByCode.keys) }

  func speeds(countryCode: String) -> LegalPolicySpeeds? {
    speedsByCode[countryCode.trimmingCharacters(in: .whitespaces).uppercased()]
  }

  func toMap() -> [String: Any?] {
    ["revision": revision, "policies": policies.map { $0.toMap() }]
  }

  static func parse(_ body: String) -> LegalPolicyDocument? {
    // intentional-suppression: a body that breaks the document contract is no document
    guard let root = try? JSONSerialization.jsonObject(with: Data(body.utf8)) as? [String: Any] else { return nil }
    return parseLegalPolicyDocument(root)
  }
}

private let maxRevision = 9_007_199_254_740_991.0
private let statuses: Set<String> = ["likelyLegal", "restricted", "notRoadLegal", "unknown"]
private let confidences: Set<String> = ["high", "medium", "low"]

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LegalPolicyDocument.kt `parseLegalPolicyDocument`
private func parseLegalPolicyDocument(_ root: [String: Any]) -> LegalPolicyDocument? {
  guard let revision = finiteNumber(root["revision"]),
        revision.truncatingRemainder(dividingBy: 1) == 0, (1...maxRevision).contains(revision),
        let rows = root["policies"] as? [[String: Any]], !rows.isEmpty
  else { return nil }
  let policies = rows.compactMap(parseLegalPolicy)
  guard policies.count == rows.count,
        Set(policies.map(\.code)).count == rows.count,
        Set(policies.map(\.alpha3)).count == rows.count
  else { return nil }
  return LegalPolicyDocument(revision: Int64(revision), policies: policies)
}

private func parseLegalPolicy(_ row: [String: Any]) -> LegalPolicy? {
  guard let name = text(row["name"]),
        let code = text(row["code"], matching: "[A-Z]{2}"),
        let alpha3 = text(row["alpha3"], matching: "[A-Z]{3}"),
        let legalSpeedKmh = speedKmh(row["legalSpeedKmh"]),
        let warningSpeedKmh = speedKmh(row["warningSpeedKmh"]),
        let referenceSpeedKmh = speedKmh(row["referenceSpeedKmh"]),
        let status = text(row["status"]), statuses.contains(status),
        let confidence = text(row["confidence"]), confidences.contains(confidence),
        let labelCoordinate = coordinate(row["labelCoordinate"]),
        let speedLimitBasis = text(row["speedLimitBasis"]),
        let warningText = nullable(row["warningText"], { text($0) }),
        let sourceUrl = text(row["sourceUrl"]), isHttpsUrl(sourceUrl),
        let checkedAt = text(row["checkedAt"], matching: "[0-9]{4}-[0-9]{2}-[0-9]{2}"), isRealDate(checkedAt),
        let details = parseLegalPolicyDetails(row["details"])
  else { return nil }
  if let limit = legalSpeedKmh ?? referenceSpeedKmh, let warningSpeedKmh, warningSpeedKmh >= limit { return nil }
  return LegalPolicy(
    name: name,
    code: code,
    alpha3: alpha3,
    legalSpeedKmh: legalSpeedKmh,
    warningSpeedKmh: warningSpeedKmh,
    referenceSpeedKmh: referenceSpeedKmh,
    status: status,
    confidence: confidence,
    labelCoordinate: labelCoordinate,
    speedLimitBasis: speedLimitBasis,
    warningText: warningText,
    sourceUrl: sourceUrl,
    checkedAt: checkedAt,
    details: details
  )
}

private func parseLegalPolicyDetails(_ value: Any?) -> LegalPolicyDetails? {
  guard let row = value as? [String: Any],
        let vehicleScope = text(row["vehicleScope"]),
        let `where` = text(row["where"]),
        let equipment = text(row["equipment"]),
        let insurance = text(row["insurance"]),
        let notes = text(row["notes"])
  else { return nil }
  return LegalPolicyDetails(
    vehicleScope: vehicleScope,
    where: `where`,
    equipment: equipment,
    insurance: insurance,
    notes: notes
  )
}

private func text(_ value: Any?, matching pattern: String? = nil) -> String? {
  guard let text = value as? String, !text.isEmpty else { return nil }
  guard let pattern else { return text }
  return text.range(of: "\\A\(pattern)\\z", options: .regularExpression) == nil ? nil : text
}

private func nullable<Value>(_ value: Any?, _ parse: (Any) -> Value?) -> Value?? {
  guard let value else { return .none }
  if value is NSNull { return .some(nil) }
  return parse(value).map { .some($0) }
}

private func finiteNumber(_ value: Any?) -> Double? {
  guard let number = nonBooleanNumber(value)?.doubleValue, number.isFinite else { return nil }
  return number
}

private func speedKmh(_ value: Any?) -> Double?? {
  nullable(value) { finiteNumber($0).flatMap { $0 > 0 ? $0 : nil } }
}

private func coordinate(_ value: Any?) -> [Double]? {
  guard let values = value as? [Any], values.count == 2,
        let longitude = finiteNumber(values[0]), (-180...180).contains(longitude),
        let latitude = finiteNumber(values[1]), (-90...90).contains(latitude)
  else { return nil }
  return [longitude, latitude]
}

private func isHttpsUrl(_ value: String) -> Bool {
  guard let url = URL(string: value), let host = url.host else { return false }
  return url.scheme?.lowercased() == "https" && !host.isEmpty
}

private func isRealDate(_ value: String) -> Bool {
  let parts = value.split(separator: "-").compactMap { Int($0) }
  return DateComponents(
    calendar: Calendar(identifier: .gregorian),
    year: parts[0],
    month: parts[1],
    day: parts[2]
  ).isValidDate
}
