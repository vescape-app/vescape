package app.vescape.core.config

/**
 * @parity /modules/vescape-core/core/swift/config/BoardConfigFields.swift
 */
enum class BoardConfigFlagField(val id: String) {
  LEDS_ON("leds.on"),
  HEADLIGHTS_ON("leds.headlights_on"),
}

/**
 * @parity /modules/vescape-core/core/swift/config/BoardConfigFields.swift `encodeFlag`
 */
fun encodeFlag(type: RefloatConfigValueType, enabled: Boolean): Any =
  if (type == RefloatConfigValueType.BOOL) enabled else if (enabled) 1.0 else 0.0
