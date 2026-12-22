import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideTrackChunkCodec.kt `RideTrackFix`
internal struct RideTrackFix: Equatable {
  let fixAtMs: Int64
  let latitudeE7: Int64
  let longitudeE7: Int64
  let accuracyCm: Int64?
  let gpsSpeedCentiMps: Int64?
  let bearingCentiDeg: Int64?
  let altitudeCm: Int64?
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideTrackChunkCodec.kt `RideTrackChunkCodec`
internal enum RideTrackChunkCodec {
  static let version = 1
  private static let columns = 7

  static func encode(_ fixes: [RideTrackFix]) throws -> Data {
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

  static func decode(_ blob: Data) throws -> [RideTrackFix] {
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
