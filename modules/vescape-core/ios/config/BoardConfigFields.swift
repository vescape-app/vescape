import Foundation
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/config/BoardConfigFields.kt
enum BoardConfigFlagField: String, CaseIterable {
  case ledsOn = "leds.on"
  case headlightsOn = "leds.headlights_on"

  var id: String { rawValue }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/config/BoardConfigFields.kt `volatileLightsFields`
func volatileLightsFields(_ refloatBaseVersion: String?) -> Set<String> {
  lightsCommandChangesBoardConfig(refloatBaseVersion)
    ? [BoardConfigFlagField.ledsOn.id, BoardConfigFlagField.headlightsOn.id]
    : []
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/config/BoardConfigFields.kt `encodeFlag`
func encodeFlag(_ type: RefloatConfigValueType, _ enabled: Bool) -> Any {
  type == .bool ? enabled : (enabled ? 1.0 : 0.0)
}
