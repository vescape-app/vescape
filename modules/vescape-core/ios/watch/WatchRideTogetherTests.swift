import XCTest
@testable import VescapeNative

/// @parity /watch/wearos/src/test/java/app/vescape/wear/WatchRideTogetherTest.kt
final class WatchRideTogetherTests: XCTestCase {
  private func rider(
    _ id: String,
    northM: Double = 100,
    eastM: Double = 0,
    name: String? = nil,
    stale: Bool = false,
    batteryPercent: Int? = 60,
    batteryLevel: TelemetryLevel = .normal,
    heatLevel: TelemetryLevel = .normal
  ) -> RideTogetherFrameRider {
    RideTogetherFrameRider(
      id: id, name: name ?? id, colorArgb: 0, eastM: eastM, northM: northM, stale: stale,
      batteryPercent: batteryPercent, batteryLevel: batteryLevel, heatLevel: heatLevel
    )
  }

  private func group(_ riders: RideTogetherFrameRider..., courseDeg: Double = 0) -> WatchRideTogether {
    WatchRideTogether(courseDeg: courseDeg, spanM: 600, riders: riders)
  }

  func testRowsRunNearestFirstTiesById() {
    let rows = group(
      rider("far", northM: 900),
      rider("b", northM: 50),
      rider("a", northM: 0, eastM: 50),
      rider("near", northM: 10)
    ).roster()

    XCTAssertEqual(rows.map(\.rider.id), ["near", "a", "b", "far"])
  }

  func testAloneIsAnEmptyRoster() {
    XCTAssertTrue(group().roster().isEmpty)
  }

  func testBearingIsRelativeToTheCourse() {
    let row = group(rider("a", northM: 100), courseDeg: 90).roster()[0]

    XCTAssertEqual(row.bearingDeg, 270, accuracy: 1e-9)
  }

  func testNamesAreCutToFiveCharactersWithoutSplittingAScalar() {
    let rows = group(
      rider("a", northM: 1, name: "Maksymilian"),
      rider("b", northM: 2, name: "🛹🛹🛹🛹🛹🛹"),
      rider("c", northM: 3, name: "Ola")
    ).roster()

    XCTAssertEqual(rows.map(\.name), ["Maksy", "🛹🛹🛹🛹🛹", "Ola"])
  }

  func testStaleReadsLostWhateverTheReadingsSay() {
    let status = rideTogetherStatus(rider("a", stale: true, batteryLevel: .critical, heatLevel: .critical))

    XCTAssertEqual(status, .stale)
  }

  func testHotOutranksALowBattery() {
    let status = rideTogetherStatus(rider("a", batteryPercent: 5, batteryLevel: .critical, heatLevel: .warning))

    XCTAssertEqual(status, .hot(.warning))
  }

  func testBatteryCarriesItsLevel() {
    let status = rideTogetherStatus(rider("a", batteryPercent: 25, batteryLevel: .warning))

    XCTAssertEqual(status, .battery(percent: 25, level: .warning))
  }

  func testNoBoardIsADashAndAHotRiderWithoutOneStillShowsTheThermometer() {
    XCTAssertEqual(rideTogetherStatus(rider("a", batteryPercent: nil)), .noBoard)
    XCTAssertEqual(rideTogetherStatus(rider("b", batteryPercent: nil, heatLevel: .critical)), .hot(.critical))
  }

  func testALabelFlagsHeatElseABatteryAboveNormalNeverAStaleRider() {
    XCTAssertEqual(
      rideTogetherLabelFlag(rider("a", batteryPercent: 5, batteryLevel: .critical, heatLevel: .warning)), .hot(.warning)
    )
    XCTAssertEqual(
      rideTogetherLabelFlag(rider("b", batteryPercent: 12, batteryLevel: .critical)), .battery(percent: 12, level: .critical)
    )
    XCTAssertNil(rideTogetherLabelFlag(rider("c", batteryPercent: 80)))
    XCTAssertNil(rideTogetherLabelFlag(rider("d", batteryPercent: nil)))
    XCTAssertNil(rideTogetherLabelFlag(rider("e", stale: true, heatLevel: .critical)))
  }

  func testTheWristKeepsTheLastCourseWhileFramesCarryNone() {
    let moving = WatchRideTogether.accepting(RideTogetherFrame(courseDeg: 120, spanM: 600, riders: []), previous: nil)
    let stopped = WatchRideTogether.accepting(RideTogetherFrame(courseDeg: nil, spanM: 600, riders: []), previous: moving)

    XCTAssertEqual(stopped.courseDeg, 120)
  }

  func testDistanceLabelsDropTheSpaceBeforeTheUnit() {
    XCTAssertEqual(rideTogetherDistanceLabel(680, distanceUnit: "km"), "680m")
    XCTAssertEqual(rideTogetherDistanceLabel(2_100, distanceUnit: "km"), "2.1km")
    XCTAssertEqual(rideTogetherDistanceLabel(2_100, distanceUnit: "mi"), "1.3mi")
  }
}
