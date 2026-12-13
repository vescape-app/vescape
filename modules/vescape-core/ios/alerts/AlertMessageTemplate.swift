import VescapeCore
import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `ALERT_BEEP_SPACING_MS`
internal let alertBeepSpacingMs: Double = 350

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `ALERT_SPEECH_DELAY_MS`
internal let alertSpeechDelayMs: Int64 = 350
internal let alertSpeechMaxDelayMs: Int64 = 1500

internal func speechDelayMs(_ durationMs: Int64) -> Int64 {
  min(max(alertSpeechDelayMs, durationMs), alertSpeechMaxDelayMs)
}

internal func alertControlUnit(_ controlId: String) -> String {
  telemetryMetricByControlId[controlId]?.unit ?? ""
}

internal func formatAlertValue(_ value: Double, _ controlId: String) -> String {
  telemetryMetricByControlId[controlId]?.formatValue(value) ?? String(format: "%.0f", value)
}

internal typealias DiagnosticSink = (String, [String: Any?]) -> Void

private func collectUnknownPlaceholders(in text: String) -> [String] {
  var results: [String] = []
  var current = ""
  var inside = false
  for ch in text {
    if ch == "{" {
      inside = true
      current = "{"
    } else if inside {
      current.append(ch)
      if ch == "}" {
        if !results.contains(current) { results.append(current) }
        inside = false
        current = ""
      }
    }
  }
  return results
}

private func stripPlaceholders(in text: String) -> String {
  var result = ""
  var skip = false
  for ch in text {
    if ch == "{" { skip = true; continue }
    if skip {
      if ch == "}" { skip = false }
      continue
    }
    result.append(ch)
  }
  return result
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `renderAlertMessageTemplate`
internal func renderAlertMessageTemplate(
  _ template: String,
  alert: FiredAlert,
  batteryPercent: Double?,
  onDiagnostic: DiagnosticSink? = nil,
  distanceUnit: String = "km",
  temperatureUnit: String = "celsius"
) -> String {
  let isBattery = alert.controlId == "battery"
  let isTemp = alert.controlId == "motor-temp" || alert.controlId == "controller-temp"
  func format(_ value: Double) -> String {
    if alert.controlId == "speed" {
      return UnitPresentation.formatSpokenSpeed(value, distanceUnit)
    }
    if isTemp {
      return String(format: "%.0f", UnitPresentation.temperatureFromC(value, temperatureUnit))
    }
    return formatAlertValue(value, alert.controlId)
  }
  let unit = if alert.controlId == "speed" {
    UnitPresentation.speedUnit(distanceUnit)
  } else if isTemp {
    temperatureUnit == "fahrenheit" ? "°F" : "°C"
  } else {
    alertControlUnit(alert.controlId)
  }
  var text = template
  text = text.replacingOccurrences(
    of: "{value}",
    with: format(alert.value)
  )
  text = text.replacingOccurrences(
    of: "{threshold}",
    with: format(alert.threshold)
  )
  text = text.replacingOccurrences(of: "{unit}", with: unit)
  if isBattery {
    text = text.replacingOccurrences(
      of: "{voltage}",
      with: formatAlertValue(alert.value, alert.controlId)
    )
    if let batteryPercent {
      text = text.replacingOccurrences(of: "{percent}", with: String(format: "%.0f", batteryPercent))
    } else if text.contains("{percent}") {
      onDiagnostic?("alert_template_placeholder_unavailable", [
        "placeholder": "{percent}",
        "rule_id": alert.ruleId,
        "control_id": alert.controlId,
      ])
      text = text.replacingOccurrences(of: "{percent}", with: "")
    }
  } else {
    for placeholder in ["{voltage}", "{percent}"] {
      if text.contains(placeholder) {
        onDiagnostic?("alert_template_placeholder_unavailable", [
          "placeholder": placeholder,
          "rule_id": alert.ruleId,
          "control_id": alert.controlId,
        ])
        text = text.replacingOccurrences(of: placeholder, with: "")
      }
    }
  }
  if text.contains("{") {
    let unknowns = collectUnknownPlaceholders(in: text)
    if !unknowns.isEmpty {
      onDiagnostic?("alert_template_unknown_placeholder", [
        "placeholders": unknowns.joined(separator: ","),
        "rule_id": alert.ruleId,
      ])
      text = stripPlaceholders(in: text)
    }
  }
  return text.trimmingCharacters(in: .whitespaces)
}
