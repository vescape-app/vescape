import CoreBluetooth
import Foundation
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardPresenceScanner.kt
/// @platform-diff iOS has no scan start quota or Location requirement, so the scan never gives way and is never blind.
@MainActor
final class BoardPresenceScanner: NSObject {
  private static let startSettleMs: Int64 = 250
  private static let unknownRssi = 127
  private static let weakestRssi = -127

  var onSeen: ((_ bleId: String, _ rssi: Int) -> Void)?
  var onWithdrawn: ((_ bleId: String) -> Void)?
  var onBluetoothOff: (() -> Void)?

  private(set) var watched: Set<String> = []
  private var watchedPeripherals: [UUID: String] = [:]
  private let scheduler: Scheduler
  private let isAuthorized: () -> Bool
  private let makeCentral: (CBCentralManagerDelegate) -> VescCentralManager
  private var central: VescCentralManager?
  private var hubScan: VirtualHubScan?
  private var announced: [String: Int] = [:]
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
    guard bleIds != watched else { return }
    let added = bleIds.subtracting(watched)
    let watchedRadio = !watchedPeripherals.isEmpty
    watched = bleIds
    watchedPeripherals = Dictionary(
      bleIds.compactMap { bleId in UUID(uuidString: bleId).map { ($0, bleId) } }, uniquingKeysWith: { first, _ in first }
    )
    syncHubScan()
    if watchedPeripherals.isEmpty {
      stopRadio()
    } else if !watchedRadio {
      pendingStart = scheduler.postDelayed(Self.startSettleMs) { [weak self] in
        self?.pendingStart = nil
        self?.startBleScan()
      }
    }
    for bleId in added {
      if let rssi = announced[bleId] { onSeen?(bleId, rssi) }
    }
  }

  func retry() {
    guard pendingStart == nil else { return }
    startBleScan()
  }

  func canSeeNow(_ bleId: String) -> Bool {
    if isVirtualBoardId(bleId) { return true }
    guard isAuthorized() else { return false }
    switch central?.state {
    case .poweredOff, .unauthorized, .unsupported: return false
    default: return true
    }
  }

  func isAnnounced(_ bleId: String) -> Bool { announced[bleId] != nil }

  func discovered(_ peripheralId: UUID, rssi: Int) {
    guard let bleId = watchedPeripherals[peripheralId] else { return }
    onSeen?(bleId, rssi == Self.unknownRssi ? Self.weakestRssi : rssi)
  }

  func announce(_ bleId: String, rssi: Int) {
    announced[bleId] = rssi
    if watched.contains(bleId) { onSeen?(bleId, rssi) }
  }

  func withdraw(_ bleId: String) {
    announced[bleId] = nil
    onWithdrawn?(bleId)
  }

  func radioStateChanged() {
    scanning = false
    guard !watchedPeripherals.isEmpty else { return }
    if central?.state != .poweredOn { onBluetoothOff?() }
    retry()
  }

  private func syncHubScan() {
    if !watched.contains(where: isVirtualBoardId) {
      hubScan?.stop()
      hubScan = nil
      announced = [:]
    } else if hubScan == nil {
      hubScan = VirtualBoards.scan(
        scheduler: scheduler,
        onDevice: { [weak self] in self?.announce($0.id, rssi: $0.rssi) },
        onDeviceLost: { [weak self] in self?.withdraw($0) }
      )
    }
  }

  private func startBleScan() {
    guard !scanning, !watchedPeripherals.isEmpty, isAuthorized() else { return }
    let central = self.central ?? makeCentral(self)
    self.central = central
    guard central.state == .poweredOn else { return }
    scanning = true
    central.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: true])
  }

  private func stopRadio() {
    pendingStart?.cancel()
    pendingStart = nil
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
    let peripheralId = peripheral.identifier
    let rssi = RSSI.intValue
    MainActor.assumeIsolated { discovered(peripheralId, rssi: rssi) }
  }
}
