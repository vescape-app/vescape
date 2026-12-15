import CoreBluetooth
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/externalbattery/ExternalBatteryScanner.kt `ExternalBatteryAdvertisement`
struct ExternalBatteryAdvertisement {
  let deviceId: String
  let name: String
  let driver: BmsDriver
  let rssi: Int
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/externalbattery/ExternalBatteryScanner.kt
/// @parity /modules/vescape-core/src/index.ts `ExternalBatteryScanErrorEvent`
/// @platform-diff CoreBluetooth reports no scan failures, so iOS never sends `scan-failed`.
final class ExternalBatteryScanner: NSObject {
  private let log: ExternalBatteryScanLog
  private let onFound: (ExternalBatteryAdvertisement) -> Void
  private let onError: (String) -> Void
  private lazy var central = CBCentralManager(delegate: self, queue: nil)
  private var active = false
  private var hubScan: VirtualHubScan?

  init(
    log: ExternalBatteryScanLog,
    onFound: @escaping (ExternalBatteryAdvertisement) -> Void,
    onError: @escaping (String) -> Void
  ) {
    self.log = log
    self.onFound = onFound
    self.onError = onError
  }

  func start() {
    active = true
    hubScan?.stop()
    hubScan = VirtualBatteries.scan(scheduler: MainQueueScheduler()) { [weak self] in self?.onHubDevice($0) }
    scanWhenReady()
  }

  func stop() {
    guard active else { return }
    active = false
    hubScan?.stop()
    hubScan = nil
    log.stopped()
    if central.state == .poweredOn { central.stopScan() }
  }

  private func onHubDevice(_ device: VirtualHubDevice) {
    guard active, let driver = BmsDrivers.matchingName(device.name) else { return }
    onFound(.init(deviceId: device.id, name: device.name, driver: driver, rssi: device.rssi))
  }

  private func scanWhenReady() {
    switch central.state {
    case .poweredOn:
      log.started()
      central.scanForPeripherals(
        withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: true])
    case .unknown, .resetting:
      return
    default:
      log.failed("Bluetooth state \(central.state.rawValue), authorization \(CBCentralManager.authorization.rawValue)")
      onError("bluetooth-unavailable")
    }
  }
}

extension ExternalBatteryScanner: CBCentralManagerDelegate {
  func centralManagerDidUpdateState(_ central: CBCentralManager) {
    if active { scanWhenReady() }
  }

  func centralManager(
    _ central: CBCentralManager,
    didDiscover peripheral: CBPeripheral,
    advertisementData: [String: Any],
    rssi RSSI: NSNumber
  ) {
    let advertised = advertisementData[CBAdvertisementDataLocalNameKey] as? String
    let name = advertised ?? peripheral.name
    let driver = BmsDrivers.matchingName(name)
    let services = advertisementData[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID] ?? []
    log.found(
      deviceId: peripheral.identifier.uuidString, name: name, serviceUuids: services.map(\.uuidString),
      rssi: RSSI.intValue, typeId: driver?.typeId)
    guard active, let name, let driver else { return }
    onFound(.init(
      deviceId: peripheral.identifier.uuidString, name: name, driver: driver, rssi: RSSI.intValue))
  }
}
