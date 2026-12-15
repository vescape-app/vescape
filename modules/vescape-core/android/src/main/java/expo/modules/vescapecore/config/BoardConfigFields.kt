package expo.modules.vescapecore.config

import app.vescape.core.protocol.lightsCommandChangesBoardConfig

/**
 * @parity /modules/vescape-core/ios/config/BoardConfigFields.swift
 */
internal enum class BoardConfigFlagField(val id: String) {
  LEDS_ON("leds.on"),
  HEADLIGHTS_ON("leds.headlights_on"),
}

/**
 * @parity /modules/vescape-core/ios/config/BoardConfigFields.swift `volatileLightsFields`
 */
internal fun volatileLightsFields(refloatBaseVersion: String?): Set<String> =
  if (lightsCommandChangesBoardConfig(refloatBaseVersion)) {
    setOf(BoardConfigFlagField.LEDS_ON.id, BoardConfigFlagField.HEADLIGHTS_ON.id)
  } else {
    emptySet()
  }

/**
 * @parity /modules/vescape-core/ios/config/BoardConfigFields.swift `encodeFlag`
 */
internal fun encodeFlag(type: RefloatConfigValueType, enabled: Boolean): Any =
  if (type == RefloatConfigValueType.BOOL) enabled else if (enabled) 1.0 else 0.0
