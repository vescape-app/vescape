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
  private let onFound: (ExternalBatteryAdvertisement) -> Void
  private let onError: (String) -> Void
  private lazy var central = CBCentralManager(delegate: self, queue: nil)
  private var active = false

  init(onFound: @escaping (ExternalBatteryAdvertisement) -> Void, onError: @escaping (String) -> Void) {
    self.onFound = onFound
    self.onError = onError
  }

  func start() {
    active = true
    scanWhenReady()
  }

  func stop() {
    guard active else { return }
    active = false
    if central.state == .poweredOn { central.stopScan() }
  }

  private func scanWhenReady() {
    switch central.state {
    case .poweredOn:
      central.scanForPeripherals(
        withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: true])
    case .unknown, .resetting:
      return
    default:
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
    guard active, let name = advertised ?? peripheral.name, let driver = BmsDrivers.matchingName(name)
    else { return }
    onFound(.init(
      deviceId: peripheral.identifier.uuidString, name: name, driver: driver, rssi: RSSI.intValue))
  }
}
