import Foundation
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/externalbattery/ExternalBatterySessionManager.kt
/// @platform-diff iOS reads and writes the small settings rows on the main queue, so no separate
/// storage queue is needed to keep them in order.
final class ExternalBatterySessionController {
  static let shared = ExternalBatterySessionController()

  private var emit: ((String, [String: Any?]) -> Void)?
  private var frontend: ObjectIdentifier?

  private lazy var scanner = ExternalBatteryScanner(
    log: ExternalBatteryScanLog(log: Self.record),
    onFound: { [unowned self] in onFound($0) },
    onError: { [unowned self] in emit?("onExternalBatteryScanError", ["error": $0]) })
  private lazy var session = ExternalBatterySession(
    scheduler: MainQueueScheduler(),
    nowMs: Self.nowMs,
    transportFor: {
      VirtualBatteries.create(deviceId: $0) ?? ExternalBatteryGatt(deviceId: $0, profile: $1, log: Self.record)
    },
    log: Self.record,
    onChanged: { [unowned self] in publish() })
  private var visible = true
  private var scanWanted = false

  func load() {
    onMain {
      do {
        self.session.setBatteries(try self.store().batteries())
      } catch {
        RecordingStorageFailure.reportRead(operation: "external_battery_list", error: error)
      }
    }
  }

  func setBoardLink(deviceId: String?, connectedBoardId: String?) {
    onMain { self.session.setBoardLink(deviceId: deviceId, connectedBoardId: connectedBoardId) }
  }

  func setVisible(_ visible: Bool) {
    onMain {
      self.visible = visible
      self.session.setVisible(visible)
      self.updateScan()
      if visible { self.publish() }
    }
  }

  func emitState() {
    onMain { self.publish() }
  }

  func setWatched(_ batteryIds: Set<String>) {
    onMain { self.session.setWatched(batteryIds) }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/externalbattery/ExternalBatterySessionManager.kt `attachFrontend`
  func attachFrontend(_ frontend: ObjectIdentifier, emit: @escaping (String, [String: Any?]) -> Void) {
    onMain {
      self.frontend = frontend
      self.emit = emit
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/externalbattery/ExternalBatterySessionManager.kt `detachFrontend`
  func detachFrontend(_ frontend: ObjectIdentifier) {
    onMain {
      guard self.frontend == frontend else { return }
      self.frontend = nil
      self.emit = nil
      self.setScanning(false)
      self.setWatched([])
      self.stopCandidate()
    }
  }

  func setScanning(_ scanning: Bool) {
    onMain {
      self.scanWanted = scanning
      self.updateScan()
    }
  }

  func startCandidate(deviceId: String, typeId: String) {
    onMain { _ = self.session.startCandidate(deviceId: deviceId, typeId: typeId) }
  }

  func stopCandidate() {
    onMain { self.session.stopCandidate() }
  }

  func saveCandidate(name: String, boardId: String?, onResult: @escaping (String?) -> Void) {
    keepCandidate(onResult) { candidate in
      ExternalBattery(
        id: UUID().uuidString.lowercased(), name: name, typeId: candidate.typeId, boardId: boardId,
        deviceId: candidate.deviceId)
    }
  }

  func linkCandidate(batteryId: String, onResult: @escaping (Bool) -> Void) {
    keepCandidate({ onResult($0 != nil) }) { candidate in
      self.session.batteries.first { $0.id == batteryId && $0.typeId == candidate.typeId }
    }
  }

  func update(batteryId: String, name: String, boardId: String?, onResult: @escaping (Bool) -> Void) {
    change("external_battery_update", onResult) { store in
      guard let current = try store.batteries().first(where: { $0.id == batteryId }) else { return false }
      try store.save(
        ExternalBattery(
          id: current.id, name: name, typeId: current.typeId, boardId: boardId, deviceId: current.deviceId),
        updatedAtMs: Self.nowMs())
      return true
    }
  }

  func delete(batteryId: String, onResult: @escaping (Bool) -> Void) {
    change("external_battery_delete", onResult) { store in
      try store.delete(batteryId)
      return true
    }
  }

  private func keepCandidate(
    _ onResult: @escaping (String?) -> Void,
    batteryFor: @escaping (ExternalBatteryConnection) -> ExternalBattery?
  ) {
    onMain {
      guard let candidate = self.session.candidate, candidate.link.reading != nil,
        let battery = batteryFor(candidate)
      else { return onResult(nil) }
      let isNew = !self.session.batteries.contains { $0.id == battery.id }
      self.change(
        "external_battery_save", { onResult($0 ? battery.id : nil) },
        beforeApply: { self.session.adoptCandidate(as: battery.id) }
      ) { store in
        let nowMs = Self.nowMs()
        try store.linkDevice(batteryId: battery.id, deviceId: candidate.deviceId, updatedAtMs: nowMs)
        if isNew { try store.save(battery, updatedAtMs: nowMs) }
        return true
      }
    }
  }

  private func change(
    _ operation: String,
    _ onResult: @escaping (Bool) -> Void,
    beforeApply: @escaping () -> Void = {},
    write: @escaping (ExternalBatteryStore) throws -> Bool
  ) {
    onMain {
      do {
        let store = try self.store()
        guard try write(store) else {
          Self.recordStore(operation, "not saved")
          return onResult(false)
        }
        let batteries = try store.batteries()
        beforeApply()
        self.session.setBatteries(batteries)
      } catch {
        RecordingStorageFailure.report(operation: operation, category: "write_failed", error: error)
        Self.recordStore(operation, "not saved")
        return onResult(false)
      }
      Self.recordStore(operation, "saved")
      AppDataRepository.notifyDataChanged(.settings)
      onResult(true)
    }
  }

  private static func record(_ eventName: String, _ properties: [String: Any?]) {
    DiagnosticReporter.shared.capture(
      eventName: eventName,
      properties: properties.merging(["operation": "external_battery"]) { _, new in new })
  }

  private static func recordStore(_ operation: String, _ result: String) {
    record("external_battery_store", ["phase": operation, "message": result])
  }

  private func store() throws -> ExternalBatteryStore {
    ExternalBatteryStore(writer: try VescapeDatabase.requirePool())
  }

  private func updateScan() {
    if scanWanted, visible { scanner.start() } else { scanner.stop() }
  }

  /// @parity /modules/vescape-core/src/index.ts `ExternalBatteryDeviceEvent`
  private func onFound(_ found: ExternalBatteryAdvertisement) {
    guard !session.isTaken(found.deviceId) else { return }
    emit?(
      "onExternalBatteryDevice",
      [
        "id": found.deviceId, "name": found.name, "type": found.driver.typeId,
        "typeLabel": found.driver.label, "rssi": found.rssi,
      ])
  }

  /// @parity /modules/vescape-core/src/index.ts `ExternalBatteryStateEvent`
  private func publish() {
    let state: [String: Any?] = [
      "batteries": session.batteries.map { battery -> [String: Any?] in
        [
          "id": battery.id,
          "name": battery.name,
          "type": battery.typeId,
          "typeLabel": BmsDrivers.byTypeId(battery.typeId)?.label,
          "boardId": battery.boardId,
          "linked": battery.deviceId != nil,
        ].merging(Self.describe(session.connection(battery.id))) { value, _ in value }
      },
      "candidate": session.candidate.map { candidate -> [String: Any?] in
        ["deviceId": candidate.deviceId, "type": candidate.typeId]
          .merging(Self.describe(candidate)) { value, _ in value }
      },
    ]
    emit?("onExternalBatteryState", state)
  }

  private func onMain(_ work: @escaping () -> Void) {
    if Thread.isMainThread { work() } else { DispatchQueue.main.async(execute: work) }
  }

  private static func nowMs() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }

  /// @parity /modules/vescape-core/src/index.ts `ExternalBatteryConnection`
  private static func describe(_ connection: ExternalBatteryConnection?) -> [String: Any?] {
    [
      "phase": (connection?.link.phase ?? .idle).rawValue,
      "error": connection?.link.error?.rawValue,
      "reading": connection?.link.reading.map {
        ["capturedAtMs": $0.capturedAtMs, "cellVoltages": $0.cellVoltages] as [String: Any]
      },
      "rssi": connection?.link.rssi,
    ]
  }
}
