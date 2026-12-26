import XCTest
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/telemetry/sanitizers/FreeSpinMetricSanitizerTest.kt
final class FreeSpinTests: XCTestCase {
  private lazy var spinUp = [sample(0, 20, 10), sample(500, 40, 5)]

  func testSpinUpOnLittleCurrentIsExcludedFromEverySpeedMetric() {
    let result = sanitizeTelemetrySamples(spinUp)

    XCTAssertEqual(freeSpin(result), [false, true])
    let spin = result.samples[1]
    XCTAssertTrue(spin.excludedFromAvgSpeed && spin.excludedFromMaxSpeed && spin.excludedFromMaxDuty)
    XCTAssertEqual(result.exclusions.filter { $0.reason == EXCLUSION_REASON_FREE_SPIN }.map(\.startMs), [500])
  }

  func testTheSameClimbWithARiderOnBoardIsKept() {
    let result = sanitizeTelemetrySamples([sample(0, 20, 100), sample(500, 40, 120)])

    XCTAssertEqual(freeSpin(result), [false, false])
  }

  func testSpinUpWhileRidingBackwardsIsExcluded() {
    let result = sanitizeTelemetrySamples([sample(0, -20, -10), sample(500, -40, -5)])

    XCTAssertEqual(freeSpin(result), [false, true])
  }

  func testSamplesTooFarApartAreNotReadAsAClimb() {
    let result = sanitizeTelemetrySamples([sample(0, 20, 5), sample(1_600, 45, 5)])

    XCTAssertEqual(freeSpin(result), [false, false])
  }

  func testSteadySpinningAfterASpinUpStaysExcludedUntilThreeLoadedSamples() {
    let result = sanitizeTelemetrySamples(spinUp + [
      sample(1_000, 40, 10),
      sample(1_500, 40, 10),
      sample(2_000, 38, -60),
      sample(2_500, 36, -60),
      sample(3_000, 34, -60),
      sample(3_500, 34, 10),
    ])

    XCTAssertEqual(freeSpin(result), [false, true, true, true, true, true, false, false])
  }

  func testOneLoadedLookingSampleDoesNotEndTheSpin() {
    let result = sanitizeTelemetrySamples(spinUp + [
      sample(1_000, 38, -60),
      sample(1_500, 38, 10),
      sample(2_000, 36, -60),
    ])

    XCTAssertEqual(freeSpin(result), [false, true, true, true, true])
  }

  func testSpinEndsWhenSpeedReturnsToWhereItStarted() {
    let result = sanitizeTelemetrySamples(spinUp + [sample(1_000, 30, 0), sample(1_500, 24, 0)])

    XCTAssertEqual(freeSpin(result), [false, true, true, false])
  }

  func testSpinTimesOutAfterTenSecondsWhileTheMotorWorks() {
    let result = sanitizeTelemetrySamples(spinUp + (1...12).map { sample(500 + Int64($0) * 1_000, 40, 6) })

    XCTAssertTrue(freeSpin(result)[1..<11].allSatisfy { $0 })
    XCTAssertEqual(Array(freeSpin(result).suffix(2)), [false, false])
  }

  func testSteadyRidingAfterASpinReleasesTheLatchWellUnderTimeout() {
    let atTwoHz = sanitizeTelemetrySamples(spinUp + (1...6).map { sample(500 + Int64($0) * 500, 40, 10) })
    XCTAssertEqual(freeSpin(atTwoHz), [false, true, true, true, false, false, false, false])

    let atTenHz = sanitizeTelemetrySamples(spinUp + (1...25).map { sample(500 + Int64($0) * 100, 40, 10) })
    let firstReleasedIndex = atTenHz.samples.indices.first { $0 >= 2 && !atTenHz.samples[$0].excludedFromMaxSpeed }!
    XCTAssertLessThanOrEqual(500 + Int64(firstReleasedIndex - 1) * 100, 2_000)

    let coastThenSteady = sanitizeTelemetrySamples(
      spinUp +
        (1...6).map { sample(500 + Int64($0) * 500, 40, 2) } +
        (7...10).map { sample(500 + Int64($0) * 500, 40, 12) }
    )
    XCTAssertTrue(freeSpin(coastThenSteady)[1..<8].allSatisfy { $0 })
    XCTAssertEqual(Array(freeSpin(coastThenSteady).suffix(2)), [false, false])
  }

  func testShortSampleWobbleAt100MsIsNotASpin() {
    let wobble = (0...20).map { i in
      sample(Int64(i) * 100, i % 2 == 0 ? 20 : 21, 5)
    }

    let result = sanitizeTelemetrySamples(wobble)

    XCTAssertTrue(freeSpin(result).allSatisfy { !$0 })
  }

  func testWheelHeldAtTheSpeedLimitInTheAirStaysExcludedPastTheTimeout() {
    let result = sanitizeTelemetrySamples(spinUp + (1...30).map { sample(500 + Int64($0) * 1_000, 40, 1) })

    XCTAssertTrue(freeSpin(result).dropFirst().allSatisfy { $0 })
  }

  func testASpinCrossingTwoBatchesStaysExcluded() {
    let first = sanitizeTelemetrySamples(spinUp)
    let second = sanitizeTelemetrySamples(
      [sample(1_000, 40, 10), sample(1_500, 40, 10)],
      freeSpinCarry: first.freeSpinCarry
    )

    XCTAssertEqual(freeSpin(second), [true, true])
  }

  func testASpinWindowCrossingAFlushBoundaryIsStillDetected() {
    let first = sanitizeTelemetrySamples([sample(0, 20, 10), sample(100, 20, 10), sample(200, 20, 10)])
    let second = sanitizeTelemetrySamples(
      [sample(300, 40, 5), sample(400, 40, 1)],
      freeSpinCarry: first.freeSpinCarry
    )

    XCTAssertEqual(freeSpin(first), [false, false, false])
    XCTAssertEqual(freeSpin(second), [true, true])
  }

  func testFullRateAndTwoHzSubsetAgreeOnSharedSamples() {
    let fullRate = (0...90).map { i -> BucketTelemetryPoint in
      let atMs = Int64(i) * 100
      if atMs <= 2_000 {
        return sample(atMs, i % 2 == 0 ? 20 : 21, 5)
      } else if atMs <= 2_500 {
        return sample(atMs, 20 + Double(atMs - 2_000) / 500.0 * 20, 5)
      } else if atMs <= 4_000 {
        return sample(atMs, 40, 1)
      } else {
        return sample(atMs, 40, 12)
      }
    }
    let twoHz = fullRate.filter { $0.capturedAtMs % 500 == 0 }

    let fullResult = sanitizeTelemetrySamples(fullRate)
    let twoHzResult = sanitizeTelemetrySamples(twoHz)

    let fullShared = fullRate.indices
      .filter { fullRate[$0].capturedAtMs % 500 == 0 }
      .map { fullResult.samples[$0].excludedFromMaxSpeed }
    XCTAssertTrue(freeSpin(twoHzResult).contains(true))
    XCTAssertEqual(freeSpin(twoHzResult), fullShared)
  }

  func testBoardsAreReadSeparately() {
    let result = sanitizeTelemetrySamples([
      sample(0, 20, 10, board: "a"),
      sample(250, 0, 0, board: "b"),
      sample(500, 40, 5, board: "a"),
      sample(750, 0, 0, board: "b"),
    ])

    XCTAssertEqual(freeSpin(result), [false, false, true, false])
  }

  private func freeSpin(_ result: SanitizationResult) -> [Bool] {
    result.samples.map(\.excludedFromMaxSpeed)
  }

  private func sample(_ atMs: Int64, _ speedKmh: Double, _ motorCurrentA: Double, board: String = "board-1") -> BucketTelemetryPoint {
    BucketTelemetryPoint(
      capturedAtMs: atMs,
      boardId: board,
      speedCentiKmh: Int(speedKmh * 100),
      batteryVoltageMv: 80_000,
      motorCurrentMa: Int(motorCurrentA * 1_000),
      batteryCurrentMa: 0,
      dutyPermille: 500,
      odometerCm: nil,
      tempMosfetDeciC: nil,
      tempMotorDeciC: nil
    )
  }
}
