import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/battery/ExternalBatterySession.kt `ExternalBattery`
public struct ExternalBattery: Equatable, Sendable {
  public let id: String
  public let name: String
  public let typeId: String
  public let boardId: String?
  public let deviceId: String?

  public init(id: String, name: String, typeId: String, boardId: String?, deviceId: String?) {
    self.id = id
    self.name = name
    self.typeId = typeId
    self.boardId = boardId
    self.deviceId = deviceId
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/battery/ExternalBatterySession.kt `ExternalBatteryConnection`
public struct ExternalBatteryConnection {
  public let deviceId: String
  public let typeId: String
  public let link: ExternalBatteryLink
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/battery/ExternalBatterySession.kt `ExternalBatterySession`
public final class ExternalBatterySession {
  public private(set) var batteries: [ExternalBattery] = []
  public private(set) var candidate: ExternalBatteryConnection?

  private let scheduler: Scheduler
  private let nowMs: () -> Int64
  private let transportFor: (_ deviceId: String, _ gatt: BmsGattProfile) -> ExternalBatteryTransport
  private let log: ExternalBatteryLog
  private let onChanged: () -> Void

  private var connections: [String: ExternalBatteryConnection] = [:]
  private var watched: Set<String> = []
  private var pausedCandidate: (deviceId: String, typeId: String)?
  private var visible = true
  private var boardDeviceId: String?
  private var connectedBoardId: String?

  public init(
    scheduler: Scheduler,
    nowMs: @escaping () -> Int64,
    transportFor: @escaping (_ deviceId: String, _ gatt: BmsGattProfile) -> ExternalBatteryTransport,
    log: @escaping ExternalBatteryLog,
    onChanged: @escaping () -> Void
  ) {
    self.scheduler = scheduler
    self.nowMs = nowMs
    self.transportFor = transportFor
    self.log = log
    self.onChanged = onChanged
  }

  public func connection(_ batteryId: String) -> ExternalBatteryConnection? { connections[batteryId] }

  public func setBatteries(_ next: [ExternalBattery]) {
    batteries = next
    refresh()
    onChanged()
  }

  public func setWatched(_ batteryIds: Set<String>) {
    let opened = batteryIds.subtracting(watched)
    watched = batteryIds
    refresh(retryNow: opened)
  }

  public func setVisible(_ visible: Bool) {
    guard self.visible != visible else { return }
    self.visible = visible
    if !visible {
      let paused = candidate.map { (deviceId: $0.deviceId, typeId: $0.typeId) }
      stopCandidate()
      pausedCandidate = paused
    }
    refresh(retryNow: visible ? watched : [])
    guard visible, let resumed = pausedCandidate else { return }
    pausedCandidate = nil
    _ = startCandidate(deviceId: resumed.deviceId, typeId: resumed.typeId)
  }

  public func setBoardLink(deviceId: String?, connectedBoardId: String?) {
    guard boardDeviceId != deviceId || self.connectedBoardId != connectedBoardId else { return }
    let boardCameOn = self.connectedBoardId != connectedBoardId
    boardDeviceId = deviceId
    self.connectedBoardId = connectedBoardId
    if let deviceId, candidate?.deviceId == deviceId { stopCandidate() }
    refresh(retryNow: boardCameOn ? Set(batteries.filter(isBoardConnected).map(\.id)) : [])
  }

  public func startCandidate(deviceId: String, typeId: String) -> Bool {
    guard visible, !isTaken(deviceId), let driver = BmsDrivers.byTypeId(typeId) else {
      log(
        "external_battery_connect_refused",
        [
          "ble_id": deviceId,
          "bms_type": typeId,
          "visible": visible,
          "used_by_board": deviceId == boardDeviceId,
          "already_saved": batteries.contains { $0.deviceId == deviceId },
        ])
      return false
    }
    stopCandidate()
    let started = connect(deviceId, driver)
    candidate = started
    started.link.start()
    return true
  }

  public func stopCandidate() {
    pausedCandidate = nil
    guard let stopped = candidate else { return }
    candidate = nil
    stopped.link.stop()
    onChanged()
  }

  public func adoptCandidate(as batteryId: String) {
    guard let adopted = candidate else { return }
    candidate = nil
    watched.insert(batteryId)
    connections.updateValue(adopted, forKey: batteryId)?.link.stop()
  }

  public func isTaken(_ deviceId: String) -> Bool {
    deviceId == boardDeviceId || batteries.contains { $0.deviceId == deviceId }
  }

  private func refresh(retryNow: Set<String> = []) {
    for (id, connection) in connections
    where batteries.first(where: { $0.id == id })?.deviceId != connection.deviceId {
      connections.removeValue(forKey: id)
      connection.link.stop()
    }
    for battery in batteries {
      guard isWanted(battery) else {
        connections[battery.id]?.link.stop()
        continue
      }
      guard let deviceId = battery.deviceId, let driver = BmsDrivers.byTypeId(battery.typeId) else { continue }
      let connection = connections[battery.id] ?? connect(deviceId, driver)
      connections[battery.id] = connection
      if connection.link.phase == .idle || retryNow.contains(battery.id) { connection.link.start() }
    }
  }

  private func isWanted(_ battery: ExternalBattery) -> Bool {
    if let deviceId = battery.deviceId, deviceId == boardDeviceId { return false }
    return isBoardConnected(battery) || (visible && watched.contains(battery.id))
  }

  private func isBoardConnected(_ battery: ExternalBattery) -> Bool {
    battery.boardId != nil && battery.boardId == connectedBoardId
  }

  private func connect(_ deviceId: String, _ driver: BmsDriver) -> ExternalBatteryConnection {
    let boardConnected = { [weak self] in
      guard let self else { return false }
      return self.batteries.contains { $0.deviceId == deviceId && self.isBoardConnected($0) }
    }
    return ExternalBatteryConnection(
      deviceId: deviceId,
      typeId: driver.typeId,
      link: ExternalBatteryLink(
        driver: driver, transport: transportFor(deviceId, driver.gatt), scheduler: scheduler,
        nowMs: nowMs,
        isBoardConnected: boardConnected,
        log: { [log, weak self] eventName, properties in
          let context: [String: Any?] = [
            "ble_id": deviceId, "bms_type": driver.typeId,
            "visible": self?.visible, "board_connected": boardConnected(),
          ]
          log(eventName, properties.merging(context) { _, new in new })
        },
        onChanged: onChanged))
  }
}
