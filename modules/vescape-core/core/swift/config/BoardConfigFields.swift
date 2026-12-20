import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigFields.kt
public enum BoardConfigFlagField: String, CaseIterable {
  case ledsOn = "leds.on"
  case headlightsOn = "leds.headlights_on"

  public var id: String { rawValue }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigFields.kt `encodeFlag`
public func encodeFlag(_ type: RefloatConfigValueType, _ enabled: Bool) -> Any {
  type == .bool ? enabled : (enabled ? 1.0 : 0.0)
}
