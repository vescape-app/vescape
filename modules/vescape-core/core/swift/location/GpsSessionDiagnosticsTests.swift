import VescapeCore
import XCTest

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/location/GpsSessionDiagnosticsTest.kt
@MainActor
final class GpsSessionDiagnosticsTests: XCTestCase {
  func testIgnoresFixesBeforeBeginAndReturnsNilSummaryWhenInactive() {
    let diagnostics = GpsSessionDiagnostics()
    XCTAssertFalse(diagnostics.isActive)
    diagnostics.recordFix(precise: true, atMs: 1_000)
    XCTAssertNil(diagnostics.finish(endedAtMs: 2_000))
  }

  func testAccumulatesCountsDelaysAndLastFixAgeAcrossSession() {
    let diagnostics = GpsSessionDiagnostics()
    diagnostics.begin(atMs: 1_000)
    XCTAssertTrue(diagnostics.isActive)

    diagnostics.recordFix(precise: false, atMs: 1_500)
    diagnostics.recordFix(precise: true, atMs: 2_200)
    diagnostics.recordFix(precise: true, atMs: 3_000)

    let summary = diagnostics.finish(endedAtMs: 4_500)
    XCTAssertEqual(
      summary,
      GpsSessionSummary(
        fixCount: 3,
        preciseFixCount: 2,
        firstFixDelayMs: 500,
        firstPreciseFixDelayMs: 1_200,
        lastFixAgeMs: 1_500,
        durationMs: 3_500
      )
    )
    XCTAssertFalse(diagnostics.isActive)
    XCTAssertNil(diagnostics.finish(endedAtMs: 5_000))
  }

  func testBeginResetsPriorStateCleanly() {
    let diagnostics = GpsSessionDiagnostics()
    diagnostics.begin(atMs: 100)
    diagnostics.recordFix(precise: true, atMs: 200)

    diagnostics.begin(atMs: 10_000)
    let summary = diagnostics.finish(endedAtMs: 12_000)
    XCTAssertEqual(
      summary,
      GpsSessionSummary(
        fixCount: 0,
        preciseFixCount: 0,
        firstFixDelayMs: nil,
        firstPreciseFixDelayMs: nil,
        lastFixAgeMs: nil,
        durationMs: 2_000
      )
    )
  }
}
