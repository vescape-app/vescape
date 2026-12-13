import VescapeCore
import XCTest
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/alerts/AlertMessageTemplateTest.kt
final class AlertMessageTemplateTests: XCTestCase {
  private func alert(
    controlId: String = "duty",
    value: Double = 75.0,
    threshold: Double = 70.0,
    thresholdMax: Double? = nil
  ) -> FiredAlert {
    FiredAlert(
      ruleId: "r1",
      controlId: controlId,
      value: value,
      threshold: threshold,
      thresholdMax: thresholdMax,
      spec: "tts:test",
      rangeDepth: nil,
      firedAt: 0
    )
  }

  func testSpeedUnitsConvertPlaceholdersAndPreserveLiteralText() {
    let sample = alert(controlId: "speed", value: 40.2336, threshold: 40.0)
    let template = "{value} {unit} over {threshold} {unit}; literal km/h"
    XCTAssertEqual("25 mph over 25 mph; literal km/h",
      renderAlertMessageTemplate(template, alert: sample, batteryPercent: nil, distanceUnit: "mi"))
    XCTAssertEqual("40 km/h over 40 km/h; literal km/h",
      renderAlertMessageTemplate(template, alert: sample, batteryPercent: nil, distanceUnit: "km"))
    XCTAssertEqual(40.0, sample.threshold)
  }

  func testTemperatureUnitsConvertPlaceholders() {
    let sample = alert(controlId: "motor-temp", value: 90.0, threshold: 80.0)
    let template = "Motor {value} {unit} over {threshold} {unit}"
    XCTAssertEqual("Motor 194 °F over 176 °F",
      renderAlertMessageTemplate(template, alert: sample, batteryPercent: nil, temperatureUnit: "fahrenheit"))
    XCTAssertEqual("Motor 90 °C over 80 °C",
      renderAlertMessageTemplate(template, alert: sample, batteryPercent: nil, temperatureUnit: "celsius"))
  }

  func testBasicPlaceholdersRendered() {
    let result = renderAlertMessageTemplate(
      "{value} {unit} over {threshold} {unit}",
      alert: alert(controlId: "duty", value: 75.0, threshold: 70.0),
      batteryPercent: nil
    )
    XCTAssertEqual("75 % over 70 %", result)
  }

  func testBatteryVoltagePlaceholderRendered() {
    let result = renderAlertMessageTemplate(
      "Battery {voltage} volts, {percent}%",
      alert: alert(controlId: "battery", value: 48.5, threshold: 50.0),
      batteryPercent: 42.0
    )
    XCTAssertEqual("Battery 48.5 volts, 42%", result)
  }

  func testBatteryPercentMissingRecordsDiagnostic() {
    var diagnostics: [String] = []
    let result = renderAlertMessageTemplate(
      "Battery {voltage} volts, {percent}%",
      alert: alert(controlId: "battery", value: 48.5, threshold: 50.0),
      batteryPercent: nil,
      onDiagnostic: { name, _ in diagnostics.append(name) }
    )
    XCTAssertEqual("Battery 48.5 volts, %", result)
    XCTAssertTrue(diagnostics.contains("alert_template_placeholder_unavailable"))
  }

  func testBatteryPlaceholdersUnavailableForNonBattery() {
    var diagnostics: [String] = []
    let result = renderAlertMessageTemplate(
      "Speed {value} {unit} voltage={voltage} pct={percent}",
      alert: alert(controlId: "speed", value: 25.0, threshold: 20.0),
      batteryPercent: 80.0,
      onDiagnostic: { name, _ in diagnostics.append(name) }
    )
    XCTAssertEqual("Speed 25 km/h voltage= pct=", result)
    XCTAssertEqual(2, diagnostics.filter { $0 == "alert_template_placeholder_unavailable" }.count)
  }

  func testUnknownPlaceholderStrippedWithDiagnostic() {
    var diagnostics: [String] = []
    let result = renderAlertMessageTemplate(
      "Alert {value} {unknown}",
      alert: alert(controlId: "speed", value: 25.0, threshold: 20.0),
      batteryPercent: nil,
      onDiagnostic: { name, _ in diagnostics.append(name) }
    )
    XCTAssertEqual("Alert 25", result)
    XCTAssertTrue(diagnostics.contains("alert_template_unknown_placeholder"))
  }

  func testNoBracesInOutputWhenAllPlaceholdersResolved() {
    let result = renderAlertMessageTemplate(
      "{value} {unit}",
      alert: alert(controlId: "motor-temp", value: 65.3, threshold: 60.0),
      batteryPercent: nil
    )
    XCTAssertFalse(result.contains("{"))
  }

  func testUnitMapCorrect() {
    XCTAssertEqual("km/h", alertControlUnit("speed"))
    XCTAssertEqual("V", alertControlUnit("battery"))
    XCTAssertEqual("%", alertControlUnit("duty"))
    XCTAssertEqual("°C", alertControlUnit("motor-temp"))
    XCTAssertEqual("A", alertControlUnit("motor-current"))
    XCTAssertEqual("°C", alertControlUnit("controller-temp"))
    XCTAssertEqual("A", alertControlUnit("batt-current"))
    XCTAssertEqual("°", alertControlUnit("imu"))
    XCTAssertEqual("", alertControlUnit("footpad"))
  }
}
