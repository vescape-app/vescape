import Foundation

/// @parity /src/modules/ride-together/lib/roster.ts `RIDER_STALE_AFTER_MS`
/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/RideTogetherRoster.kt `RIDE_TOGETHER_STALE_AFTER_MS`
let RIDE_TOGETHER_STALE_AFTER_MS: Int64 = 5_000

/// @parity /src/modules/ride-together/lib/riderColor.ts `RIDER_HUES`
/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/RideTogetherRoster.kt `RIDE_TOGETHER_RIDER_COLORS`
let RIDE_TOGETHER_RIDER_COLORS: [UInt32] = [
  0xFF06_B6D4,
  0xFF22_C55E,
  0xFFF5_9E0B,
  0xFFC0_84FC,
  0xFF38_BDF8,
]

/// @parity /src/modules/ride-together/lib/riderColor.ts `riderPaletteIndex`
/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/RideTogetherRoster.kt `rideTogetherRiderPaletteIndex`
func rideTogetherRiderPaletteIndex(_ id: String) -> Int {
  var hash: UInt32 = 0x811C_9DC5
  for byte in id.utf8 {
    hash = (hash ^ UInt32(byte)) &* 0x0100_0193
  }
  return Int(hash % UInt32(RIDE_TOGETHER_RIDER_COLORS.count))
}

func rideTogetherRiderColor(_ id: String) -> UInt32 {
  RIDE_TOGETHER_RIDER_COLORS[rideTogetherRiderPaletteIndex(id)]
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/RideTogetherRoster.kt `RideTogetherRosterRider`
struct RideTogetherRosterRider: Equatable {
  var id: String
  var name: String
  var position: WatchGeoPoint?
  var stale: Bool
  var away: Bool
  var lastSeenMs: Int64
  var soc: Double? = nil
  var motorTempC: Double? = nil
  var ctrlTempC: Double? = nil
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/RideTogetherRoster.kt `RideTogetherRoster`
struct RideTogetherRoster: Equatable {
  var ownRiderId: String?
  var riders: [RideTogetherRosterRider]
}
