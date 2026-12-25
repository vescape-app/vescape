import XCTest
@testable import VescapeNative

final class AppDataRepositoryBoardLinkTests: XCTestCase {
  private func roundTrip(_ link: [String: Any?]) -> [String: Any?]? {
    let bleId = BoardLinkPersistence.normalized(link)?["bleId"] as? String
    var values: [String: Any] = [:]
    for (key, value) in BoardLinkPersistence.settings(from: link) {
      if let value { values[key] = value }
    }
    return BoardLinkPersistence.compose(bleId: bleId, values: values)
  }

  func testV3IdentityFieldsSurviveRoundTrip() {
    let link = roundTrip([
      "bleId": "AA:BB",
      "transport": "direct",
      "linkVersion": 4,
      "hasBms": true,
      "vescFirmwareVersion": "FW 6.05",
      "refloatVersion": "2.1.0",
      "refloatBaseVersion": "1.4.0",
      "futureField": "ignored",
    ])

    XCTAssertEqual(link?["bleId"] as? String, "AA:BB")
    XCTAssertEqual(link?["transport"] as? String, "direct")
    XCTAssertEqual(link?["linkVersion"] as? Int, 4)
    XCTAssertEqual(link?["hasBms"] as? Bool, true)
    XCTAssertEqual(link?["vescFirmwareVersion"] as? String, "FW 6.05")
    XCTAssertEqual(link?["refloatVersion"] as? String, "2.1.0")
    XCTAssertEqual(link?["refloatBaseVersion"] as? String, "1.4.0")
    XCTAssertNil(link?["futureField"] ?? nil)
  }

  func testHasBmsFalseSurvivesRoundTrip() {
    let link = roundTrip([
      "bleId": "AA:BB",
      "transport": 84,
      "linkVersion": 4,
      "hasBms": false,
      "vescFirmwareVersion": "FW 6.05",
      "refloatVersion": "2.1.0",
      "refloatBaseVersion": "1.4.0",
    ])

    XCTAssertEqual(link?["hasBms"] as? Bool, false)
  }

  func testStoredOutdatedLinkVersionReadsAsLegacy() {
    let link = BoardLinkPersistence.compose(
      bleId: "AA:BB",
      values: ["transport": "84", "linkVersion": 3, "hasBms": true]
    )

    XCTAssertNotNil(link)
    XCTAssertNil(link?["linkVersion"] ?? nil)
  }

  func testStoredLinkWithoutVersionReadsAsLegacy() {
    let link = BoardLinkPersistence.compose(
      bleId: "AA:BB",
      values: ["transport": "84", "hasBms": true]
    )

    XCTAssertNotNil(link)
    XCTAssertNil(link?["linkVersion"] ?? nil)
  }

  func testLegacyBleIdAndTransportReadsAsTelemetryCapableLink() {
    let link = roundTrip([
      "bleId": "AA:BB",
      "transport": 84,
    ])

    XCTAssertNotNil(link)
    XCTAssertEqual(link?["bleId"] as? String, "AA:BB")
    XCTAssertEqual(link?["transport"] as? Int, 84)
    XCTAssertNil(link?["hasBms"] ?? nil)
  }

  func testMalformedLinkIsIgnored() {
    XCTAssertNil(roundTrip(["bleId": "", "transport": 84]))
    XCTAssertNil(roundTrip(["bleId": "AA:BB", "transport": 999]))
  }

  func testControllerIdSurvivesRoundTripAndClearsOnRelinkOrUnlink() {
    let linked = roundTrip([
      "bleId": "AA:BB",
      "transport": "direct",
      "linkVersion": 4,
      "hasBms": true,
      "vescFirmwareVersion": "FW 6.05",
      "refloatVersion": "2.1.0",
      "refloatBaseVersion": "1.4.0",
      "controllerId": "0123456789abcdef10203040",
    ])
    XCTAssertEqual(linked?["controllerId"] as? String, "0123456789abcdef10203040")

    let relinkSettings = Dictionary(
      uniqueKeysWithValues: BoardLinkPersistence.settings(from: [
        "bleId": "CC:DD",
        "transport": "direct",
        "linkVersion": 4,
        "hasBms": false,
      ])
    )
    XCTAssertTrue(relinkSettings.keys.contains("controllerId"))
    XCTAssertNil(relinkSettings["controllerId"] ?? nil)

    let unlinkSettings = Dictionary(uniqueKeysWithValues: BoardLinkPersistence.settings(from: nil))
    XCTAssertTrue(unlinkSettings.keys.contains("controllerId"))
    XCTAssertNil(unlinkSettings["controllerId"] ?? nil)
  }
}
