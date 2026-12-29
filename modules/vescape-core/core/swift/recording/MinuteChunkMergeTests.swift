import VescapeCore
import XCTest

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/recording/MinuteChunkMergeTest.kt
final class MinuteChunkMergeTests: XCTestCase {
  private func sample(_ atMs: Int64, _ speed: Int64) -> TelemetrySample {
    TelemetrySample(
      capturedAtMs: atMs, elapsedRealtimeMs: atMs / 2, canId: nil, flags: 0,
      values: [Int64?](repeating: speed, count: TELEMETRY_CHUNK_VALUE_COLUMNS))
  }

  private func fix(_ atMs: Int64, _ latitudeE7: Int64 = 520_000_000) -> RideTrackFix {
    RideTrackFix(
      fixAtMs: atMs, latitudeE7: latitudeE7, longitudeE7: 210_000_000, accuracyCm: 500, gpsSpeedCentiMps: nil,
      bearingCentiDeg: nil, altitudeCm: nil)
  }

  func testTelemetryIsSortedAndTheStoredSampleWinsATie() {
    let incoming = [sample(4_000, 2), sample(3_000, 2), sample(2_000, 2), sample(2_000, 3)]
    let merged = mergeTelemetrySamples(stored: [sample(1_000, 1), sample(3_000, 1)], incoming: incoming)
    XCTAssertEqual(merged, [sample(1_000, 1), sample(2_000, 2), sample(3_000, 1), sample(4_000, 2)])
    XCTAssertEqual(merged, mergeTelemetrySamples(stored: merged, incoming: incoming))
  }

  func testPhoneFixesWinWithinFiveSecondsAndWatchFixesFillGaps() {
    let phone = [fix(0), fix(10_000)]
    let watch = [fix(21_000, 2), fix(4_999, 2), fix(5_000, 2), fix(10_000, 2), fix(15_000, 2), fix(15_001, 2)]
    XCTAssertEqual(mergeRideTrackFixes(stored: phone, incoming: watch), [fix(0), fix(10_000), fix(15_001, 2), fix(21_000, 2)])
  }

  func testRepeatedAndSupersetMergesKeepEveryDecision() {
    let phone = [fix(0), fix(1_000)]
    let watch = stride(from: Int64(0), through: 30_000, by: 500).map { fix($0, 2) }
    let merged = mergeRideTrackFixes(stored: phone, incoming: watch)
    XCTAssertEqual(merged.filter { $0.latitudeE7 == 2 }.count, 48)
    XCTAssertEqual(merged, mergeRideTrackFixes(stored: merged, incoming: watch))
    XCTAssertEqual(merged, mergeRideTrackFixes(stored: merged, incoming: watch.reversed()))

    let partial = mergeRideTrackFixes(stored: phone, incoming: Array(watch.prefix(20)))
    XCTAssertEqual(merged, mergeRideTrackFixes(stored: partial, incoming: watch))
  }

  func testUnionKeepsFixesInsideThePhoneWindowAndTheStoredFixWinsATie() {
    let stored = [fix(0), fix(10_000)]
    let incoming = [fix(12_000, 2), fix(10_000, 2), fix(1_000, 2)]
    let union = unionRideTrackFixes(stored: stored, incoming: incoming)
    XCTAssertEqual(union, [fix(0), fix(1_000, 2), fix(10_000), fix(12_000, 2)])
    XCTAssertEqual(union, unionRideTrackFixes(stored: union, incoming: incoming))
    XCTAssertEqual(union.map(\.fixAtMs), unionRideTrackFixes(stored: incoming, incoming: stored).map(\.fixAtMs))
  }

  func testEmptySidesPassThrough() {
    XCTAssertEqual(mergeRideTrackFixes(stored: [], incoming: [fix(2), fix(1)]), [fix(1), fix(2)])
    XCTAssertEqual(mergeRideTrackFixes(stored: [fix(1)], incoming: []), [fix(1)])
  }
}
