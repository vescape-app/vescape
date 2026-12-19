import Foundation

private let maxLoggedDevices = 100

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/battery/ExternalBatteryLog.kt `ExternalBatteryLog`
public typealias ExternalBatteryLog = (_ eventName: String, _ properties: [String: Any?]) -> Void

func logHex(_ bytes: [UInt8]) -> String {
  bytes.map { String(format: "%02x", $0) }.joined()
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/battery/ExternalBatteryLog.kt `ExternalBatteryScanLog`
public final class ExternalBatteryScanLog {
  private struct Sighting: Hashable {
    let deviceId: String
    let name: String?
  }

  private let log: ExternalBatteryLog
  private var seen: Set<Sighting> = []
  private var running = false

  public init(log: @escaping ExternalBatteryLog) { self.log = log }

  public func started() {
    seen = []
    running = true
    log("external_battery_scan_started", [:])
  }

  public func found(deviceId: String, name: String?, serviceUuids: [String], rssi: Int, typeId: String?) {
    guard running, seen.count < maxLoggedDevices else { return }
    guard name != nil || !serviceUuids.isEmpty else { return }
    guard seen.insert(Sighting(deviceId: deviceId, name: name)).inserted else { return }
    log(
      "external_battery_scan_device",
      [
        "message": name ?? "(no name)",
        "phase": typeId == nil ? "ignored" : "matched",
        "bms_type": typeId,
        "ble_id": typeId == nil ? nil : deviceId,
        "services": serviceUuids.joined(separator: " "),
        "rssi": rssi,
      ])
  }

  public func failed(_ reason: String) {
    running = false
    log("external_battery_scan_failed", ["message": reason])
  }

  public func stopped() {
    guard running else { return }
    running = false
    log("external_battery_scan_stopped", ["message": "\(seen.count) devices"])
  }
}
