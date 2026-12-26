import XCTest
@testable import VescapeNative

final class LegalPolicyResolverTests: XCTestCase {
  private func document(_ code: String) throws -> LegalPolicyDocument {
    try XCTUnwrap(LegalPolicyDocument.parse(#"{"version":"a","policies":[{"code":"\#(code)","legalSpeedKmh":25}]}"#))
  }

  func testOnlyCountriesWithSpeedsBecomeAJurisdiction() {
    XCTAssertEqual(LegalPolicyResolver.normalizeCountryCode(" pl", supported: ["PL"]), "PL")
    XCTAssertNil(LegalPolicyResolver.normalizeCountryCode("US", supported: ["PL"]))
    XCTAssertNil(LegalPolicyResolver.normalizeCountryCode(nil, supported: ["PL"]))
  }

  func testAMissingDocumentAndAnEmptyGeocoderAreUnavailable() async throws {
    let failed = LegalPolicyResolver(document: { .empty }, countryLookup: { _, _ in "BE" })
    let failedResult = await failed.resolve(latitude: 1, longitude: 2)
    XCTAssertEqual(failedResult, .unavailable)

    let document = try self.document("BE")
    let empty = LegalPolicyResolver(document: { document }, countryLookup: { _, _ in nil })
    let emptyResult = await empty.resolve(latitude: 1, longitude: 2)
    XCTAssertEqual(emptyResult, .unavailable)
  }

  func testAnExistingResolverUsesTheDocumentThatIsActiveNow() async throws {
    var active = try document("BE")
    let resolver = LegalPolicyResolver(document: { active }, countryLookup: { _, _ in "PL" })
    let before = await resolver.resolve(latitude: 1, longitude: 2)
    XCTAssertEqual(before, .resolved(nil))

    active = try document("PL")
    let after = await resolver.resolve(latitude: 1, longitude: 2)
    XCTAssertEqual(after, .resolved("PL"))
  }

  func testCancellationHasItsOwnOutcome() async throws {
    let document = try self.document("BE")
    let resolver = LegalPolicyResolver(document: { document }, countryLookup: { _, _ in
      throw CancellationError()
    })
    let result = await resolver.resolve(latitude: 1, longitude: 2)
    XCTAssertEqual(result, .cancelled)
  }
}
