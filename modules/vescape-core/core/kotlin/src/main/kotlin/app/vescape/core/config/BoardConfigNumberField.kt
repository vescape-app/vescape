package app.vescape.core.config

/**
 * @parity /modules/vescape-core/core/swift/config/BoardConfigNumberField.swift
 */
enum class BoardConfigNumberField(val id: String) {
  FAULT_ADC1("fault_adc1"),
  FAULT_ADC2("fault_adc2"),
  TILTBACK_LV("tiltback_lv"),
  TILTBACK_HV("tiltback_hv"),
  TILTBACK_DUTY("tiltback_duty"),
}
