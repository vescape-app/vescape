import CoreBluetooth
import Foundation
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardPresenceScanner.kt
/// @platform-diff iOS has no scan start quota or Location requirement, so the scan never gives way and is never blind.
@MainActor
final class BoardPresenceScanner: NSObject {
  private static let startSettleMs: Int64 = 250

  var onSeen: ((_ bleId: String) -> Void)?

  private(set) var watched: Set<String> = []
  private let scheduler: Scheduler
  private let isAuthorized: () -> Bool
  private let makeCentral: (CBCentralManagerDelegate) -> VescCentralManager
  private var central: VescCentralManager?
  private var hubScan: VirtualHubScan?
  private var pendingStart: Cancellable?
  private var scanning = false

  init(
    scheduler: Scheduler,
    isAuthorized: @escaping () -> Bool = { CBCentralManager.authorization == .allowedAlways },
    makeCentral: @escaping (CBCentralManagerDelegate) -> VescCentralManager = {
      CBCentralManager(delegate: $0, queue: nil, options: [CBCentralManagerOptionShowPowerAlertKey: false])
    }
  ) {
    self.scheduler = scheduler
    self.isAuthorized = isAuthorized
    self.makeCentral = makeCentral
  }

  func watch(_ bleIds: Set<String>) {
    stop()
    watched = bleIds
    guard !bleIds.isEmpty else { return }
    pendingStart = scheduler.postDelayed(Self.startSettleMs) { [weak self] in self?.start() }
  }

  func authorizationMayHaveChanged() {
    guard !watched.isEmpty, pendingStart == nil else { return }
    startBleScan()
  }

  func seen(_ bleId: String) {
    guard let match = watched.first(where: { $0.caseInsensitiveCompare(bleId) == .orderedSame }) else { return }
    onSeen?(match)
  }

  func radioStateChanged() {
    scanning = false
    guard !watched.isEmpty, pendingStart == nil else { return }
    startBleScan()
  }

  private func start() {
    pendingStart = nil
    if watched.contains(where: isVirtualBoardId) {
      hubScan = VirtualBoards.scan(
        scheduler: scheduler, onDevice: { [weak self] in self?.seen($0.id) }, onDeviceLost: { _ in }
      )
    }
    startBleScan()
  }

  private func startBleScan() {
    guard !scanning, !watched.allSatisfy(isVirtualBoardId), isAuthorized() else { return }
    let central = self.central ?? makeCentral(self)
    self.central = central
    guard central.state == .poweredOn else { return }
    scanning = true
    central.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: true])
  }

  private func stop() {
    watched = []
    pendingStart?.cancel()
    pendingStart = nil
    hubScan?.stop()
    hubScan = nil
    if scanning { central?.stopScan() }
    scanning = false
  }
}

extension BoardPresenceScanner: CBCentralManagerDelegate {
  nonisolated func centralManagerDidUpdateState(_ central: CBCentralManager) {
    MainActor.assumeIsolated { radioStateChanged() }
  }

  nonisolated func centralManager(
    _ central: CBCentralManager,
    didDiscover peripheral: CBPeripheral,
    advertisementData: [String: Any],
    rssi RSSI: NSNumber
  ) {
    let bleId = peripheral.identifier.uuidString
    MainActor.assumeIsolated { seen(bleId) }
  }
}
