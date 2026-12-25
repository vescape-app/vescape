import XCTest

@testable import VescapeCore

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/standalone/StandalonePrivacyFilterTest.kt
final class StandalonePrivacyFilterTests: XCTestCase {
  private let zone = PrivacyZone(centerLatitudeE7: 520_000_000, centerLongitudeE7: 210_000_000, privacyRadiusMeters: 200)

  private func fix(_ atMs: Int64, _ latitudeE7: Int64) -> RideTrackFix {
    RideTrackFix(
      fixAtMs: atMs, latitudeE7: latitudeE7, longitudeE7: 210_000_000, accuracyCm: nil, gpsSpeedCentiMps: nil, bearingCentiDeg: nil,
      altitudeCm: nil)
  }

  private func kept(_ filter: StandalonePrivacyFilter, _ atMs: [Int64]) -> [Int64] {
    atMs.filter {
      filter.keeps(TelemetrySample(
        capturedAtMs: $0, elapsedRealtimeMs: 0, canId: nil, flags: Int32(TELEMETRY_FLAG_KEYFRAME),
        values: [Int64?](repeating: nil, count: TELEMETRY_CHUNK_VALUE_COLUMNS)))
    }
  }

  func testASampleFollowsItsNearestFixWithinFifteenSecondsAndATieHidesIt() {
    let filter = StandalonePrivacyFilter(
      fixes: [fix(140_000, 530_000_000), fix(100_000, 520_000_000), fix(120_000, 530_000_000), fix(150_000, 520_000_000)],
      zones: [zone])
    XCTAssertEqual(
      kept(filter, [84_999, 85_000, 100_000, 110_000, 110_001, 144_999, 145_000, 165_000, 165_001]),
      [84_999, 110_001, 144_999, 165_001])
  }

  func testSamplesWithoutAHiddenFixStay() {
    XCTAssertEqual(kept(StandalonePrivacyFilter(fixes: [], zones: [zone]), [100_000]), [100_000])
    XCTAssertEqual(kept(StandalonePrivacyFilter(fixes: [fix(100_000, 530_000_000)], zones: [zone]), [100_000]), [100_000])
  }
}
