import VescapeCore
import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LocationTracker.kt
internal final class LocationTracker {
  private(set) var latestLocation: TelemetryLocationCapture?
  private(set) var latestPreciseLocation: TelemetryLocationCapture?
  private(set) var recentLocations: [[String: Any?]] = []
  private(set) var trailGeneration: Int64 = 0
  private var clearTrailOnNextFix = false
  private var hasSimulatedFixes = false
  private let courseDeriver = GpsCourseDeriver()
  private let recentWindowMs: () -> Int64
  private let recordLocation: (TelemetryLocationCapture) -> Void
  private let navigationFix: (TelemetryLocationCapture) -> Void
  private let persistLocation: (TelemetryLocationCapture, Bool) -> Void

  init(
    recentWindowMs: @escaping () -> Int64,
    recordLocation: @escaping (TelemetryLocationCapture) -> Void,
    navigationFix: @escaping (TelemetryLocationCapture) -> Void,
    persistLocation: @escaping (TelemetryLocationCapture, Bool) -> Void
  ) {
    self.recentWindowMs = recentWindowMs
    self.recordLocation = recordLocation
    self.navigationFix = navigationFix
    self.persistLocation = persistLocation
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LocationTracker.kt `liveLocation`
  var liveLocation: TelemetryLocationCapture? { clearTrailOnNextFix ? nil : latestLocation }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LocationTracker.kt `livePreciseLocation`
  var livePreciseLocation: TelemetryLocationCapture? { clearTrailOnNextFix ? nil : latestPreciseLocation }

  var awaitingSimulatedFix: Bool { clearTrailOnNextFix }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LocationTracker.kt `riderPosition`
  var riderPosition: TelemetryLocationCapture? { latestLocation ?? latestPreciseLocation }

  /// TODO(android parity): Android records after emitting and offers only precise fixes to
  /// recording; align consumer ordering in the Ride Track slice #448.
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LocationTracker.kt `onLocationUpdated`
  func onLocationUpdated(_ incoming: TelemetryLocationCapture, persist: Bool = true) -> TelemetryLocationCapture {
    if clearTrailOnNextFix {
      resetTrail()
      clearTrailOnNextFix = false
      hasSimulatedFixes = !persist
    }
    let location = withCourse(incoming)
    recordLocation(location)
    latestLocation = location
    navigationFix(location)
    if location.precise {
      latestPreciseLocation = location
      if persist { persistLocation(location, false) }
      appendRecent(location)
    }
    return location
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LocationTracker.kt `prefill`
  func prefill(_ incoming: TelemetryLocationCapture) {
    if clearTrailOnNextFix {
      resetTrail()
      clearTrailOnNextFix = false
      hasSimulatedFixes = true
    }
    let location = withCourse(incoming)
    latestLocation = location
    if location.precise {
      latestPreciseLocation = location
      appendRecent(location)
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LocationTracker.kt `beginSimulatedSource`
  func beginSimulatedSource() {
    flushLastGpsLocation()
    clearTrailOnNextFix = true
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LocationTracker.kt `endSimulatedSource`
  func endSimulatedSource() {
    clearTrailOnNextFix = false
    if hasSimulatedFixes {
      resetTrail()
      hasSimulatedFixes = false
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LocationTracker.kt `flushLastGpsLocation`
  func flushLastGpsLocation() {
    guard !hasSimulatedFixes, let precise = latestPreciseLocation else { return }
    persistLocation(precise, true)
  }

  private func withCourse(_ incoming: TelemetryLocationCapture) -> TelemetryLocationCapture {
    guard incoming.precise else { return incoming }
    var location = incoming
    let course = courseDeriver.derive(
      latitude: location.latitude,
      longitude: location.longitude,
      speedMps: location.speedMps,
      bearingDeg: location.bearingDeg,
      timestamp: location.timestamp
    )
    location.courseDeg = course?.bearingDeg
    location.courseSourceTimestamp = course?.sourceTimestamp
    return location
  }

  private func appendRecent(_ location: TelemetryLocationCapture) {
    recentLocations.append(location.map)
    pruneRecentLocations(now: location.timestamp)
  }

  func pruneRecentLocations(now: Int64) {
    let oldest = now - recentWindowMs()
    recentLocations.removeAll { row in
      guard let timestamp = (row["timestamp"] ?? nil) as? NSNumber else { return false }
      return timestamp.int64Value < oldest
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LocationTracker.kt `resetTrail`
  func resetTrail() {
    latestLocation = nil
    latestPreciseLocation = nil
    courseDeriver.reset()
    recentLocations.removeAll(keepingCapacity: true)
    trailGeneration += 1
  }
}
