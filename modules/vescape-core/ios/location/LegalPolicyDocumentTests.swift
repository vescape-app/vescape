import XCTest
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/location/LegalPolicyFixtures.kt
enum LegalPolicyFixtures {
  struct Case {
    let name: String
    let valid: Bool
    let body: String
  }

  private static let repoRoot = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent()
    .deletingLastPathComponent()
    .deletingLastPathComponent()
    .deletingLastPathComponent()
    .deletingLastPathComponent()

  static func publishedBody() throws -> String {
    try String(contentsOf: repoRoot.appendingPathComponent("shared/data/legal-policies.json"), encoding: .utf8)
  }

  static func cases() throws -> [Case] {
    let root = try shared()
    return try XCTUnwrap(root["cases"] as? [[String: Any]]).map { row in
      var policies = [try policy(row["policy"], omit: row["omitFromPolicy"])]
      if let second = row["second"] { policies.append(try policy(second)) }
      let document = merge(["revision": 1, "policies": policies], row["document"], omit: row["omitFromDocument"])
      return Case(
        name: try XCTUnwrap(row["name"] as? String),
        valid: try XCTUnwrap(row["valid"] as? Bool),
        body: try encode(document)
      )
    }
  }

  static func body(revision: Int, _ policies: [String: Any]...) throws -> String {
    try encode(["revision": revision, "policies": try policies.map { try policy($0) }])
  }

  static func document(revision: Int, _ overrides: [String: Any] = [:]) throws -> LegalPolicyDocument {
    try XCTUnwrap(LegalPolicyDocument.parse(try body(revision: revision, overrides)))
  }

  private static func shared() throws -> [String: Any] {
    let url = repoRoot.appendingPathComponent("modules/vescape-core/shared/legal-policy-document-cases.json")
    return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
  }

  private static func policy(_ overrides: Any?, omit: Any? = nil) throws -> [String: Any] {
    merge(try XCTUnwrap(shared()["policy"] as? [String: Any]), overrides, omit: omit)
  }

  private static func merge(_ base: [String: Any], _ overrides: Any?, omit: Any?) -> [String: Any] {
    let merged = base.merging(overrides as? [String: Any] ?? [:]) { $1 }
    let omitted = omit as? [String] ?? []
    return merged.filter { !omitted.contains($0.key) }
  }

  private static func encode(_ value: Any) throws -> String {
    String(decoding: try JSONSerialization.data(withJSONObject: value), as: UTF8.self)
  }
}

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/location/LegalPolicyDocumentTest.kt
final class LegalPolicyDocumentTests: XCTestCase {
  func testTheSharedCasesAreAcceptedAndRejectedByTheContract() throws {
    for item in try LegalPolicyFixtures.cases() {
      XCTAssertEqual(LegalPolicyDocument.parse(item.body) != nil, item.valid, item.name)
    }
  }

  func testThePublishedFileIsAValidDocument() throws {
    let document = try XCTUnwrap(LegalPolicyDocument.parse(try LegalPolicyFixtures.publishedBody()))

    XCTAssertNotNil(document.speeds(countryCode: "PL"))
    XCTAssertNil(document.speeds(countryCode: "US"))
  }

  func testABodyThatIsNotADocumentIsRejected() {
    for body in ["", "null", "[]", #"{"revision":1,"policies":["#] {
      XCTAssertNil(LegalPolicyDocument.parse(body), body)
    }
  }

  func testSpeedsUseTheLegalLimitThenTheReferenceAndDeriveAMissingWarning() throws {
    let document = try XCTUnwrap(LegalPolicyDocument.parse(try LegalPolicyFixtures.body(
      revision: 1,
      ["code": "BE", "alpha3": "BEL", "legalSpeedKmh": 25, "referenceSpeedKmh": 30],
      ["code": "CY", "alpha3": "CYP", "legalSpeedKmh": NSNull(), "warningSpeedKmh": NSNull(), "referenceSpeedKmh": 20],
      ["code": "CZ", "alpha3": "CZE", "legalSpeedKmh": NSNull(), "warningSpeedKmh": NSNull(), "referenceSpeedKmh": NSNull()],
      ["code": "XS", "alpha3": "XSL", "legalSpeedKmh": 4, "warningSpeedKmh": NSNull()]
    )))

    XCTAssertEqual(document.speeds(countryCode: "be"), LegalPolicySpeeds(warningSpeedKmh: 20, limitSpeedKmh: 25))
    XCTAssertEqual(document.speeds(countryCode: "CY"), LegalPolicySpeeds(warningSpeedKmh: 15, limitSpeedKmh: 20))
    XCTAssertEqual(document.countryCodesWithSpeeds, ["BE", "CY"])
  }

  func testTheBridgeMapCarriesEveryPublishedValue() throws {
    let map = try LegalPolicyFixtures.document(revision: 7, ["legalSpeedKmh": NSNull()]).toMap()
    let policy = try XCTUnwrap((map["policies"] as? [[String: Any?]])?.first)

    XCTAssertEqual(map["revision"] as? Int64, 7)
    XCTAssertEqual(policy["legalSpeedKmh"] as? Double?, .some(nil))
    XCTAssertEqual(policy["referenceSpeedKmh"] as? Double, 25)
    XCTAssertEqual(policy["labelCoordinate"] as? [Double], [4.7, 50.7])
    XCTAssertEqual((policy["details"] as? [String: Any?])?["insurance"] as? String, "Insurance")
  }
}
