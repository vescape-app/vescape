import VescapeCore
import XCTest
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/connection/PrivacyZoneReadStateTest.kt
final class PrivacyZoneReadStateTests: XCTestCase {
  func testReadFailureBlocksEgressAndPreservesLastTrustedZones() throws {
    var state = PrivacyZoneReadState()
    XCTAssertFalse(state.allowsLocationEgress)
    try state.reload { [] }
    XCTAssertTrue(state.allowsLocationEgress, "a successfully loaded empty list may publish")
    let trusted = PrivacyZone(centerLatitudeE7: 1, centerLongitudeE7: 2, privacyRadiusMeters: 50)
    try state.reload { [trusted] }

    XCTAssertThrowsError(try state.reload { throw CocoaError(.fileReadUnknown) })
    XCTAssertFalse(state.allowsLocationEgress, "a failed refresh blocks coordinate publication")
    XCTAssertEqual(state.zones, [trusted])
  }
}
