import VescapeCore
import XCTest

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/recording/TelemetryRecordingSamplerTest.kt
final class TelemetryRecordingSamplerTests: XCTestCase {
  private let sampler = TelemetryRecordingSampler()

  @discardableResult
  private func admit(_ atMs: Int64, force: Bool = false) -> TelemetryAdmission {
    sampler.admit(capturedAtMs: atMs, force: force)
  }

  func testKeepsASampleEveryHalfSecondFromTheLastKeptOne() {
    let kept = stride(from: Int64(0), through: 2_000, by: 100).filter { admit($0) != .skip }
    XCTAssertEqual(kept, [0, 500, 1_000, 1_500, 2_000])
  }

  func testSkippedSamplesDoNotMoveTheWindow() {
    admit(0)
    XCTAssertEqual(admit(499), .skip)
    XCTAssertEqual(admit(500), .persist)
  }

  func testForcedSampleIsKeptAndRestartsTheWindow() {
    admit(0)
    XCTAssertEqual(admit(100, force: true), .persist)
    XCTAssertEqual(admit(599), .skip)
    XCTAssertEqual(admit(600), .persist)
  }

  func testGapNeedsMoreThanNinetySecondsSinceTheLastKeptSample() {
    admit(0)
    XCTAssertEqual(admit(90_000), .persist)
    admit(90_400)
    XCTAssertEqual(admit(180_001), .persistAfterGap(gapMs: 90_001))
    XCTAssertEqual(admit(180_100), .skip)
    XCTAssertEqual(admit(270_003, force: true), .persistAfterGap(gapMs: 90_002))
  }

  func testClockSteppingBackIsSkippedUnlessForced() {
    admit(100_000)
    XCTAssertEqual(admit(50_000), .skip)
    XCTAssertEqual(admit(50_000, force: true), .persist)
    XCTAssertEqual(admit(50_500), .persist)
  }

  func testResetForgetsTheLastKeptSample() {
    admit(0)
    sampler.reset()
    XCTAssertEqual(admit(200_000), .persist)
  }

  func testConcurrentCallersKeepOneSample() {
    let lock = NSLock()
    var kept = 0
    DispatchQueue.concurrentPerform(iterations: 1_600) { _ in
      guard admit(1_000) != .skip else { return }
      lock.lock()
      kept += 1
      lock.unlock()
    }
    XCTAssertEqual(kept, 1)
  }
}
