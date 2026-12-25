import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/RideTrackChunkCodec.kt `RideTrackFix`
public struct RideTrackFix: Equatable, Sendable {
  public let fixAtMs: Int64
  public let latitudeE7: Int64
  public let longitudeE7: Int64
  public let accuracyCm: Int64?
  public let gpsSpeedCentiMps: Int64?
  public let bearingCentiDeg: Int64?
  public let altitudeCm: Int64?

  public init(
    fixAtMs: Int64, latitudeE7: Int64, longitudeE7: Int64, accuracyCm: Int64?, gpsSpeedCentiMps: Int64?,
    bearingCentiDeg: Int64?, altitudeCm: Int64?
  ) {
    self.fixAtMs = fixAtMs
    self.latitudeE7 = latitudeE7
    self.longitudeE7 = longitudeE7
    self.accuracyCm = accuracyCm
    self.gpsSpeedCentiMps = gpsSpeedCentiMps
    self.bearingCentiDeg = bearingCentiDeg
    self.altitudeCm = altitudeCm
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/RideTrackChunkCodec.kt `RideTrackChunkCodec`
public enum RideTrackChunkCodec {
  public static let version = 1
  private static let columns = 7

  public static func encode(_ fixes: [RideTrackFix]) throws -> Data {
    let base = fixes.first?.fixAtMs ?? 0
    return try MinuteChunkBlob.encode(version: version, count: fixes.count, baseMs: base) { body in
      body.column(start: base, fixes.map(\.fixAtMs))
      try body.intColumn(fixes.map(\.latitudeE7))
      try body.intColumn(fixes.map(\.longitudeE7))
      try body.nullableIntColumn(fixes.map(\.accuracyCm))
      try body.nullableIntColumn(fixes.map(\.gpsSpeedCentiMps))
      try body.nullableIntColumn(fixes.map(\.bearingCentiDeg))
      try body.nullableIntColumn(fixes.map(\.altitudeCm))
    }
  }

  public static func decode(_ blob: Data) throws -> [RideTrackFix] {
    try MinuteChunkBlob.decode(blob, version: version, columns: columns) { body, baseMs in
      let fixAt = try body.column(start: baseMs)
      let latitude = try body.intColumn()
      let longitude = try body.intColumn()
      let accuracy = try body.nullableIntColumn()
      let speed = try body.nullableIntColumn()
      let bearing = try body.nullableIntColumn()
      let altitude = try body.nullableIntColumn()
      return (0..<body.count).map { i in
        RideTrackFix(fixAtMs: fixAt[i], latitudeE7: latitude[i], longitudeE7: longitude[i], accuracyCm: accuracy[i],
          gpsSpeedCentiMps: speed[i], bearingCentiDeg: bearing[i], altitudeCm: altitude[i])
      }
    }
  }
}
