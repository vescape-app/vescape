import XCTest
@testable import VescapeCore

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/battery/BatterySocEstimatorTest.kt
final class BatterySocEstimatorTests: XCTestCase {
  private var estimator = BatterySocEstimator(onCatalogFailure: { _ in })

  override func setUpWithError() throws {
    estimator = BatterySocEstimator(onCatalogFailure: { _ in })
    estimator.loadPresets(try BatterySocEstimator.bundledPresetsJson())
  }

  func testPresetConfigEstimatesSocFromPerCellCurve() {
    let config: [String: Any] = [
      "mode": "preset", "cellPresetId": "molicel:21700:p50b", "seriesCount": 20, "parallelCount": 2,
    ]
    XCTAssertEqual(estimator.estimateBatteryPercent(voltageV: 84.0, config: config)!, 100.0, accuracy: 0.0)
    XCTAssertEqual(estimator.estimateBatteryPercent(voltageV: 50.0, config: config)!, 0.0, accuracy: 0.0)
    XCTAssertEqual(estimator.estimateBatteryPercent(voltageV: 76.0, config: config)!, 55.0, accuracy: 3.0)
  }

  func testManualConfigEstimatesSoc() {
    let config: [String: Any] = ["mode": "manual", "minVoltage": 60.0, "maxVoltage": 84.0]
    XCTAssertEqual(estimator.estimateBatteryPercent(voltageV: 84.0, config: config)!, 100.0, accuracy: 0.0)
    XCTAssertEqual(estimator.estimateBatteryPercent(voltageV: 60.0, config: config)!, 0.0, accuracy: 0.0)
  }

  func testReturnsNilForMissingOrUnknownPresetConfigs() {
    XCTAssertNil(estimator.estimateBatteryPercent(voltageV: 72.0, config: nil))
    XCTAssertNil(estimator.estimateBatteryPercent(
      voltageV: 72.0,
      config: ["mode": "preset", "cellPresetId": "missing", "seriesCount": 20, "parallelCount": 2]
    ))
  }

  func testMissingCatalogIsAttemptedAndReportedOnlyOnce() {
    var attempts = 0
    var failures: [BatterySocEstimator.CatalogFailure] = []
    let unloaded = BatterySocEstimator(
      presetLoader: { attempts += 1; throw CocoaError(.fileNoSuchFile) },
      onCatalogFailure: { failures.append($0) }
    )

    unloaded.ensureLoaded()
    unloaded.ensureLoaded()

    XCTAssertEqual(attempts, 1)
    XCTAssertEqual(failures, [.missing])
    XCTAssertFalse(unloaded.isLoaded)
  }

  func testCorruptCatalogIsReportedOnlyOnce() {
    var failures: [BatterySocEstimator.CatalogFailure] = []
    let unloaded = BatterySocEstimator(presetLoader: { "{}" }, onCatalogFailure: { failures.append($0) })

    unloaded.ensureLoaded()
    unloaded.ensureLoaded()

    XCTAssertEqual(failures, [.corrupt])
    XCTAssertFalse(unloaded.isLoaded)
  }

  func testBundledCatalogLoadsWithoutFailure() {
    var failures: [BatterySocEstimator.CatalogFailure] = []
    let bundled = BatterySocEstimator(onCatalogFailure: { failures.append($0) })

    bundled.ensureLoaded()

    XCTAssertTrue(bundled.isLoaded)
    XCTAssertEqual(failures, [])
  }

  func testReturnsNilForInvalidManualConfig() {
    XCTAssertNil(estimator.estimateBatteryPercent(
      voltageV: 72.0,
      config: ["mode": "manual", "minVoltage": 84.0, "maxVoltage": 60.0]
    ))
  }

  func testClampsTo100WhenVoltageAboveMax() {
    let config: [String: Any] = ["mode": "manual", "minVoltage": 60.0, "maxVoltage": 84.0]
    XCTAssertEqual(estimator.estimateBatteryPercent(voltageV: 90.0, config: config)!, 100.0, accuracy: 0.0)
  }

  func testClampsTo0WhenVoltageBelowMin() {
    let config: [String: Any] = ["mode": "manual", "minVoltage": 60.0, "maxVoltage": 84.0]
    XCTAssertEqual(estimator.estimateBatteryPercent(voltageV: 50.0, config: config)!, 0.0, accuracy: 0.0)
  }

  func testReturnsNilForEmptyConfig() {
    XCTAssertNil(estimator.estimateBatteryPercent(voltageV: 72.0, config: [:]))
  }

  func testManualInterpolationReturnsMidRangeValue() {
    let config: [String: Any] = ["mode": "manual", "minVoltage": 50.0, "maxVoltage": 100.0]
    let mid = estimator.estimateBatteryPercent(voltageV: 75.0, config: config)
    XCTAssertNotNil(mid)
    XCTAssertTrue(mid! > 0.0 && mid! < 100.0)
  }

  func testReturnsNilForUnknownCellPreset() {
    XCTAssertNil(estimator.getCellPreset("unknown:cell:id"))
  }

  func testPresetIrCompensationBoostsSocUnderLoad() {
    let config: [String: Any] = [
      "mode": "preset", "cellPresetId": "molicel:21700:p50b", "seriesCount": 20, "parallelCount": 2,
    ]
    let noLoad = estimator.estimateBatteryPercent(voltageV: 72.0, config: config, batteryCurrentA: 0.0)!
    let withLoad = estimator.estimateBatteryPercent(voltageV: 72.0, config: config, batteryCurrentA: 30.0)!
    XCTAssertTrue(withLoad > noLoad, "IR compensation should increase SoC under load")
  }

  func testZeroCurrentSameAsDefault() {
    let config: [String: Any] = [
      "mode": "preset", "cellPresetId": "molicel:21700:p50b", "seriesCount": 20, "parallelCount": 2,
    ]
    let withDefault = estimator.estimateBatteryPercent(voltageV: 76.0, config: config)!
    let withZero = estimator.estimateBatteryPercent(voltageV: 76.0, config: config, batteryCurrentA: 0.0)!
    XCTAssertEqual(withDefault, withZero, accuracy: 0.001)
  }

  func testManualIrCompensationUsesFallbackResistance() {
    let config: [String: Any] = ["mode": "manual", "minVoltage": 60.0, "maxVoltage": 84.0]
    let noLoad = estimator.estimateBatteryPercent(voltageV: 70.0, config: config, batteryCurrentA: 0.0)!
    let withLoad = estimator.estimateBatteryPercent(voltageV: 70.0, config: config, batteryCurrentA: 20.0)!
    XCTAssertTrue(withLoad > noLoad, "Manual mode IR compensation should increase SoC under load")
  }

  func testMissingConfigReturnsNilEvenWithCurrent() {
    XCTAssertNil(estimator.estimateBatteryPercent(voltageV: 72.0, config: nil, batteryCurrentA: 30.0))
  }
}
