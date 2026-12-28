import VescapeCore
import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/virtualboard/VirtualBoardLink.kt `VIRTUAL_BOARD_ID_PREFIX`
internal let virtualBoardIdPrefix = "vb:"

internal func isVirtualBoardId(_ deviceId: String?) -> Bool {
  deviceId?.hasPrefix(virtualBoardIdPrefix) == true
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/virtualboard/VirtualBoardLink.kt `VIRTUAL_BATTERY_ID_PREFIX`
internal let virtualBatteryIdPrefix = "vbat:"

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/virtualboard/VirtualBoardLink.kt `VirtualBoardError`
internal enum VirtualBoardError {
  static let unavailable = "VIRTUAL_BOARD_UNAVAILABLE"
  static let unavailableMessage = "Virtual Boards need a debug build"
  static let gone = "VIRTUAL_BOARD_GONE"
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/virtualboard/VirtualBoardLink.kt `VirtualHubSettings`
/// @parity /modules/vescape-core/src/index.ts `VirtualHubSettings`
internal struct VirtualHubSettings {
  let available: Bool
  let url: String?
  let defaultUrl: String?
  let overrideUrl: String?

  static let unavailable = VirtualHubSettings(available: false, url: nil, defaultUrl: nil, overrideUrl: nil)

  var bridgeValue: [String: Any?] {
    ["available": available, "url": url, "defaultUrl": defaultUrl, "overrideUrl": overrideUrl]
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/virtualboard/VirtualBoardLink.kt `VirtualHubDevice`
internal struct VirtualHubDevice {
  let id: String
  let name: String
  let rssi: Int
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/virtualboard/VirtualBoardLink.kt
internal protocol VirtualBoardLink: SessionTransport, ReconnectScanning {}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/virtualboard/VirtualBoardLink.kt `VirtualHubScan`
internal protocol VirtualHubScan: AnyObject {
  func stop()
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/virtualboard/VirtualBoardLink.kt `VirtualWorldState`
internal struct VirtualWorldState {
  let gpsActive: Bool
  let headingDeg: Double?
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/virtualboard/VirtualBoardLink.kt `VirtualWorldHandle`
internal protocol VirtualWorldHandle: AnyObject {
  var isReachable: Bool { get }
  func reconnect()
  func stop(notify: Bool)
}

/// @parity /modules/vescape-core/android/src/debug/java/expo/modules/vescapecore/virtualboard/VirtualBoards.kt
internal enum VirtualBoards {
  static func settings() -> VirtualHubSettings {
    #if DEBUG
    return VirtualHubStore.settings()
    #else
    return .unavailable
    #endif
  }

  static func setMetroHost(_ host: String?) -> VirtualHubSettings {
    #if DEBUG
    return VirtualHubStore.setMetroHost(host)
    #else
    return .unavailable
    #endif
  }

  static func setOverrideUrl(_ url: String?) -> VirtualHubSettings? {
    #if DEBUG
    return VirtualHubStore.setOverrideUrl(url)
    #else
    return .unavailable
    #endif
  }

  static func create(
    deviceId: String,
    listener: SessionTransportListener,
    scheduler: Scheduler
  ) -> VirtualBoardLink? {
    #if DEBUG
    return RemoteVirtualBoard(deviceId: deviceId, listener: listener, scheduler: scheduler)
    #else
    return nil
    #endif
  }

  static func scan(
    scheduler: Scheduler,
    onDevice: @escaping (VirtualHubDevice) -> Void,
    onDeviceLost: @escaping (String) -> Void
  ) -> VirtualHubScan? {
    #if DEBUG
    return VirtualHubClient(scheduler: scheduler, kind: .board, onDevice: onDevice, onDeviceLost: onDeviceLost)
    #else
    return nil
    #endif
  }

  static func world(
    scheduler: Scheduler,
    onState: @escaping (VirtualWorldState) -> Void,
    onLocation: @escaping (ReplayLocation) -> Void,
    onHeading: @escaping (Double?) -> Void
  ) -> VirtualWorldHandle? {
    #if DEBUG
    return VirtualWorldClient(scheduler: scheduler, onState: onState, onLocation: onLocation, onHeading: onHeading)
    #else
    return nil
    #endif
  }
}

/// @parity /modules/vescape-core/android/src/debug/java/expo/modules/vescapecore/virtualboard/VirtualBatteries.kt
internal enum VirtualBatteries {
  static func create(deviceId: String) -> ExternalBatteryTransport? {
    #if DEBUG
    return deviceId.hasPrefix(virtualBatteryIdPrefix) ? RemoteVirtualBattery(deviceId: deviceId) : nil
    #else
    return nil
    #endif
  }

  static func scan(scheduler: Scheduler, onDevice: @escaping (VirtualHubDevice) -> Void) -> VirtualHubScan? {
    #if DEBUG
    return VirtualHubClient(scheduler: scheduler, kind: .battery, onDevice: onDevice, onDeviceLost: { _ in })
    #else
    return nil
    #endif
  }
}
