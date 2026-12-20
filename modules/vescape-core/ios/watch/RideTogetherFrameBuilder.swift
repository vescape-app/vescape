import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/RideTogetherFrameBuilder.kt `RIDE_TOGETHER_DEFAULT_SPAN_M`
/// @parity /modules/vescape-core/ios/watch/WatchMapProjection.swift `defaultSpanM`
let RIDE_TOGETHER_DEFAULT_SPAN_M = 600.0

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/RideTogetherFrameBuilder.kt `RIDE_TOGETHER_NEARBY_RIDER_LIMIT`
let RIDE_TOGETHER_NEARBY_RIDER_LIMIT = 10

/// @parity /src/modules/ride-together/lib/roster.ts `NEARBY_RIDER_MAX_DISTANCE_M`
/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/RideTogetherFrameBuilder.kt `RIDE_TOGETHER_NEARBY_MAX_DISTANCE_M`
let RIDE_TOGETHER_NEARBY_MAX_DISTANCE_M = 50_000.0

/// @parity /src/modules/ride-together/lib/roster.ts `NEARBY_RIDER_BAND_M`
/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/RideTogetherFrameBuilder.kt `RIDE_TOGETHER_NEARBY_BAND_M`
let RIDE_TOGETHER_NEARBY_BAND_M = 250.0

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/RideTogetherFrameBuilder.kt `RideTogetherFrameBuilder`
enum RideTogetherFrameBuilder {
  static func build(
    roster: RideTogetherRoster,
    own: WatchGeoPoint?,
    courseDeg: Double?,
    spanM: Double?,
    nowMs: Int64
  ) -> RideTogetherFrame {
    let riders = own.map { place(roster: roster, own: $0, nowMs: nowMs) } ?? []
    let span = spanM.flatMap { $0.isFinite && $0 > 0 ? $0 : nil } ?? RIDE_TOGETHER_DEFAULT_SPAN_M
    return RideTogetherFrame(courseDeg: courseDeg, spanM: span, riders: riders)
  }

  private static func place(roster: RideTogetherRoster, own: WatchGeoPoint, nowMs: Int64) -> [RideTogetherFrameRider] {
    let placed: [RideTogetherFrameRider] = roster.riders
      .filter { $0.id != roster.ownRiderId }
      .compactMap { rider in
        guard let position = rider.position else { return nil }
        let offset = watchOffsetMeters(origin: own, point: position)
        return RideTogetherFrameRider(
          id: rider.id,
          name: rider.name,
          colorArgb: rideTogetherRiderColor(rider.id),
          eastM: offset.east,
          northM: offset.north,
          stale: rider.stale || rider.away || nowMs - rider.lastSeenMs >= RIDE_TOGETHER_STALE_AFTER_MS,
          batteryPercent: rider.soc.flatMap { $0.isFinite ? Int((min(max($0, 0), 1) * 100).rounded()) : nil },
          batteryLevel: TelemetryThresholds.batteryLevel(rider.soc),
          heatLevel: TelemetryThresholds.heatLevel(motorTempC: rider.motorTempC, ctrlTempC: rider.ctrlTempC)
        )
      }
    return nearbyOrder(placed)
  }

  /// @parity /src/modules/ride-together/lib/roster.ts `publicRiderRoster`
  /// @parity /src/modules/ride-together/lib/roster.ts `nearbyRiderRows`
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/RideTogetherFrameBuilder.kt `nearbyOrder`
  private static func nearbyOrder(_ placed: [RideTogetherFrameRider]) -> [RideTogetherFrameRider] {
    let nearest = placed.enumerated()
      .filter { $0.element.distanceM <= RIDE_TOGETHER_NEARBY_MAX_DISTANCE_M }
      .sorted { $0.element.distanceM != $1.element.distanceM ? $0.element.distanceM < $1.element.distanceM : $0.offset < $1.offset }
      .prefix(RIDE_TOGETHER_NEARBY_RIDER_LIMIT)
      .map(\.element)
    func band(_ rider: RideTogetherFrameRider) -> Double { (rider.distanceM / RIDE_TOGETHER_NEARBY_BAND_M).rounded(.down) }
    return nearest.sorted { band($0) != band($1) ? band($0) < band($1) : $0.id < $1.id }
  }
}
