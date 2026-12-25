import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchRouteStatus.kt
let watchRouteStatusMessageKey = "route-status"

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchRouteStatus.kt `WATCH_DIRECTION_POINT_PATH`
let watchDirectionPointChannel = "directionPoint"

enum WatchDirectionPointKey {
  static let version = "version"
  static let data = "data"
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchRouteStatus.kt `WatchDirectionPoint`
struct WatchDirectionPoint: Equatable {
  var latitude: Double
  var longitude: Double
  var nearTarget: Bool = false

  static func decode(context: [String: Any]) -> WatchDirectionPoint? {
    decode(payload: context[watchDirectionPointChannel] as? [String: Any])
  }

  static func decode(payload: [String: Any]?) -> WatchDirectionPoint? {
    guard let payload else { return nil }
    guard (payload[WatchDirectionPointKey.version] as? NSNumber)?.intValue == WatchDirectionPointCodec.version else {
      return nil
    }
    guard let data = payload[WatchDirectionPointKey.data] as? Data else { return nil }
    return WatchDirectionPointCodec.decode(data)
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchRouteStatus.kt `WatchDirectionPointCodec`
enum WatchDirectionPointCodec {
  static let version = 1
  private static let flagNearTarget: UInt8 = 1
  private static let byteCount = 18

  static func payload(_ target: WatchDirectionPoint?) -> [String: Any] {
    var result: [String: Any] = [WatchDirectionPointKey.version: version]
    if let target { result[WatchDirectionPointKey.data] = encode(target) }
    return result
  }

  static func encode(_ target: WatchDirectionPoint) -> Data {
    var data = Data(capacity: byteCount)
    data.append(UInt8(version))
    data.append(target.nearTarget ? flagNearTarget : 0)
    withUnsafeBytes(of: target.latitude.bitPattern.littleEndian) { data.append(contentsOf: $0) }
    withUnsafeBytes(of: target.longitude.bitPattern.littleEndian) { data.append(contentsOf: $0) }
    return data
  }

  static func decode(_ data: Data) -> WatchDirectionPoint? {
    let bytes = [UInt8](data)
    guard bytes.count == byteCount, Int(bytes[0]) == version else { return nil }
    let nearTarget = (bytes[1] & flagNearTarget) != 0
    let latitude = Double(bitPattern: uint64(bytes, at: 2))
    let longitude = Double(bitPattern: uint64(bytes, at: 10))
    guard latitude.isFinite, longitude.isFinite, latitude >= -90, latitude <= 90, longitude >= -180, longitude <= 180 else {
      return nil
    }
    return WatchDirectionPoint(latitude: latitude, longitude: longitude, nearTarget: nearTarget)
  }

  private static func uint64(_ bytes: [UInt8], at offset: Int) -> UInt64 {
    let low = UInt32(bytes[offset])
      | UInt32(bytes[offset + 1]) << 8
      | UInt32(bytes[offset + 2]) << 16
      | UInt32(bytes[offset + 3]) << 24
    let high = UInt32(bytes[offset + 4])
      | UInt32(bytes[offset + 5]) << 8
      | UInt32(bytes[offset + 6]) << 16
      | UInt32(bytes[offset + 7]) << 24
    return UInt64(low) | UInt64(high) << 32
  }
}

enum WatchRoutePhase: UInt8 { case idle = 0, computing = 1, ready = 2, failed = 3 }
enum WatchRouteNotice { case computing, receiving, location, failed }

struct WatchRouteStatus: Equatable {
  var phase: WatchRoutePhase
  var routeId: UInt32 = 0

  func notice(receivedRouteId: UInt32?, hasPosition: Bool) -> WatchRouteNotice? {
    if phase == .computing { return .computing }
    if phase == .failed { return .failed }
    guard phase == .ready else { return nil }
    if routeId == 0 || receivedRouteId != routeId { return .receiving }
    return hasPosition ? nil : .location
  }

  func canDraw(receivedRouteId: UInt32?) -> Bool {
    phase == .ready && routeId != 0 && receivedRouteId == routeId
  }
}

enum WatchRouteStatusCodec {
  static func encode(_ status: WatchRouteStatus) -> Data {
    var data = Data([1, status.phase.rawValue])
    withUnsafeBytes(of: status.routeId.littleEndian) { data.append(contentsOf: $0) }
    return data
  }

  static func decode(_ data: Data) -> WatchRouteStatus? {
    let bytes = [UInt8](data)
    guard bytes.count == 6, bytes[0] == 1, let phase = WatchRoutePhase(rawValue: bytes[1]) else { return nil }
    let id = UInt32(bytes[2]) | UInt32(bytes[3]) << 8 | UInt32(bytes[4]) << 16 | UInt32(bytes[5]) << 24
    return WatchRouteStatus(phase: phase, routeId: id)
  }

  static func routeId(_ data: Data) -> UInt32 {
    var hash: UInt32 = 2166136261
    for byte in data { hash = (hash ^ UInt32(byte)) &* 16777619 }
    return hash == 0 ? 1 : hash
  }
}
