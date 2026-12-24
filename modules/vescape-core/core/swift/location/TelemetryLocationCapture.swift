/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/location/LocationSnapshot.kt `LocationSnapshot`
/// @parity /modules/vescape-core/src/index.ts `LocationEvent`
public struct TelemetryLocationCapture: Sendable {
  public let latitude: Double
  public let longitude: Double
  public let speedMps: Double?
  public let bearingDeg: Double?
  public let accuracyM: Double?
  public let altitudeM: Double?
  public let timestamp: Int64
  public let precise: Bool
  public var courseDeg: Double?
  public var courseSourceTimestamp: Int64?

  public init(
    latitude: Double,
    longitude: Double,
    speedMps: Double?,
    bearingDeg: Double?,
    accuracyM: Double?,
    altitudeM: Double?,
    timestamp: Int64,
    precise: Bool,
    courseDeg: Double? = nil,
    courseSourceTimestamp: Int64? = nil
  ) {
    self.latitude = latitude
    self.longitude = longitude
    self.speedMps = speedMps
    self.bearingDeg = bearingDeg
    self.accuracyM = accuracyM
    self.altitudeM = altitudeM
    self.timestamp = timestamp
    self.precise = precise
    self.courseDeg = courseDeg
    self.courseSourceTimestamp = courseSourceTimestamp
  }
}
