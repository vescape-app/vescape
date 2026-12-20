import Foundation

/// @parity /watch/wearos/src/main/java/app/vescape/wear/WatchRideTogether.kt `WatchRideTogether`
struct WatchRideTogether: Equatable {
  var courseDeg: Double
  var spanM: Double
  var riders: [RideTogetherFrameRider]

  /// @parity /watch/wearos/src/main/java/app/vescape/wear/WatchRideTogether.kt `RIDE_TOGETHER_TIMEOUT_MS`
  static let timeoutMs: Int64 = 3_500

  /// @parity /watch/wearos/src/main/java/app/vescape/wear/WatchRideTogether.kt `accepting`
  static func accepting(_ frame: RideTogetherFrame, previous: WatchRideTogether?) -> WatchRideTogether {
    WatchRideTogether(
      courseDeg: frame.courseDeg ?? previous?.courseDeg ?? 0,
      spanM: frame.spanM,
      riders: frame.riders
    )
  }

  func bearingDeg(of rider: RideTogetherFrameRider) -> Double {
    relativeBearingDeg(eastM: rider.eastM, northM: rider.northM, courseDeg: courseDeg)
  }

  /// @parity /watch/wearos/src/main/java/app/vescape/wear/WatchRideTogether.kt `roster`
  func roster() -> [WatchRideTogetherRow] {
    riders
      .sorted { $0.distanceM != $1.distanceM ? $0.distanceM < $1.distanceM : $0.id < $1.id }
      .map { rider in
        WatchRideTogetherRow(
          rider: rider,
          name: String(String.UnicodeScalarView(rider.name.unicodeScalars.prefix(GROUP_ROW_NAME_CHARS))),
          bearingDeg: bearingDeg(of: rider),
          status: rideTogetherStatus(rider)
        )
      }
  }
}

/// @parity /watch/wearos/src/main/java/app/vescape/wear/WatchRideTogether.kt `WatchRideTogetherRow`
struct WatchRideTogetherRow: Equatable {
  let rider: RideTogetherFrameRider
  let name: String
  let bearingDeg: Double
  let status: WatchRideTogetherStatus
}

/// @parity /watch/wearos/src/main/java/app/vescape/wear/WatchRideTogether.kt `WatchRideTogetherStatus`
enum WatchRideTogetherStatus: Equatable {
  case stale
  case hot(TelemetryLevel)
  case battery(percent: Int, level: TelemetryLevel)
  case noBoard
}

/// @parity /watch/wearos/src/main/java/app/vescape/wear/WatchRideTogether.kt `rideTogetherStatus`
func rideTogetherStatus(_ rider: RideTogetherFrameRider) -> WatchRideTogetherStatus {
  if rider.stale { return .stale }
  if rider.heatLevel != .normal { return .hot(rider.heatLevel) }
  guard let percent = rider.batteryPercent else { return .noBoard }
  return .battery(percent: percent, level: rider.batteryLevel)
}

/// @parity /watch/wearos/src/main/java/app/vescape/wear/WatchRideTogether.kt `rideTogetherLabelFlag`
func rideTogetherLabelFlag(_ rider: RideTogetherFrameRider) -> WatchRideTogetherStatus? {
  let status = rideTogetherStatus(rider)
  switch status {
  case .hot: return status
  case .battery(_, let level) where level != .normal: return status
  default: return nil
  }
}

/// @parity /watch/wearos/src/main/java/app/vescape/wear/WatchRideTogether.kt `GROUP_ROW_NAME_CHARS`
private let GROUP_ROW_NAME_CHARS = 5

/// @parity /watch/wearos/src/main/java/app/vescape/wear/WatchRideTogether.kt `rideTogetherDistanceLabel`
func rideTogetherDistanceLabel(_ distanceM: Double, distanceUnit: String) -> String {
  UnitPresentation.distance(distanceM, distanceUnit: distanceUnit).replacingOccurrences(of: " ", with: "")
}
