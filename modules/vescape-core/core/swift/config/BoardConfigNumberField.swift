import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigNumberField.kt
public enum BoardConfigNumberField: String, CaseIterable, Sendable {
  case faultAdc1 = "fault_adc1"
  case faultAdc2 = "fault_adc2"
  case tiltbackLv = "tiltback_lv"
  case tiltbackHv = "tiltback_hv"
  case tiltbackDuty = "tiltback_duty"

  public var id: String { rawValue }
}
