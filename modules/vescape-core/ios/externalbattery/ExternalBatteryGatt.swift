import CoreBluetooth
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/externalbattery/ExternalBatteryGatt.kt
final class ExternalBatteryGatt: NSObject, ExternalBatteryTransport {
  private let deviceId: String
  private let profile: BmsGattProfile
  private let log: ExternalBatteryLog
  private lazy var central = CBCentralManager(delegate: self, queue: nil)
  private weak var listener: ExternalBatteryTransportListener?
  private var peripheral: CBPeripheral?
  private var connected = false
  private var writeCharacteristic: CBCharacteristic?

  init(deviceId: String, profile: BmsGattProfile, log: @escaping ExternalBatteryLog) {
    self.deviceId = deviceId
    self.profile = profile
    self.log = log
  }

  func connect(listener: ExternalBatteryTransportListener) {
    disconnect()
    self.listener = listener
    connectWhenReady()
  }

  func write(_ payload: [UInt8]) {
    guard let peripheral, let writeCharacteristic else { return }
    peripheral.writeValue(
      Data(payload), for: writeCharacteristic,
      type: profile.writeWithResponse ? .withResponse : .withoutResponse)
  }

  func readRssi() {
    peripheral?.readRSSI()
  }

  func disconnect() {
    listener = nil
    writeCharacteristic = nil
    connected = false
    guard let target = peripheral else { return }
    peripheral = nil
    target.delegate = nil
    if central.state == .poweredOn { central.cancelPeripheralConnection(target) }
  }

  private func logGatt(_ step: String, _ message: String, error: Error? = nil) {
    log(
      "external_battery_gatt",
      [
        "ble_id": deviceId, "phase": step, "message": message,
        "gatt_error": error.map { "\(($0 as NSError).domain) \(($0 as NSError).code): \($0.localizedDescription)" },
      ])
  }

  private func close(_ error: ExternalBatteryError) {
    let closing = listener
    disconnect()
    closing?.onTransportClosed(error)
  }

  private func connectWhenReady() {
    switch central.state {
    case .poweredOn:
      break
    case .unknown, .resetting:
      return
    default:
      logGatt("connect", "Bluetooth state \(central.state.rawValue)")
      return close(.bluetoothUnavailable)
    }
    guard let id = UUID(uuidString: deviceId),
      let target = central.retrievePeripherals(withIdentifiers: [id]).first
    else {
      logGatt("connect", "device not known to this phone")
      return close(.connectFailed)
    }
    peripheral = target
    target.delegate = self
    central.connect(target)
  }
}

extension ExternalBatteryGatt: CBCentralManagerDelegate {
  func centralManagerDidUpdateState(_ central: CBCentralManager) {
    guard listener != nil else { return }
    if central.state == .poweredOn, peripheral != nil { return }
    connectWhenReady()
  }

  func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
    guard peripheral === self.peripheral else { return }
    connected = true
    logGatt("connection", "connected")
    logGatt("mtu", String(peripheral.maximumWriteValueLength(for: .withoutResponse) + 3))
    peripheral.discoverServices([CBUUID(string: profile.serviceUuid)])
  }

  func centralManager(
    _ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?
  ) {
    guard peripheral === self.peripheral else { return }
    logGatt("connection", "failed to connect", error: error)
    close(.connectFailed)
  }

  func centralManager(
    _ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?
  ) {
    guard peripheral === self.peripheral, connected else { return }
    logGatt("connection", "disconnected", error: error)
    close(writeCharacteristic == nil ? .connectFailed : .disconnected)
  }
}

extension ExternalBatteryGatt: CBPeripheralDelegate {
  func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
    guard peripheral === self.peripheral else { return }
    logGatt("services", (peripheral.services ?? []).map(\.uuid.uuidString).joined(separator: " "), error: error)
    guard error == nil else { return close(.connectFailed) }
    let serviceId = CBUUID(string: profile.serviceUuid)
    guard let service = peripheral.services?.first(where: { $0.uuid == serviceId })
    else { return close(.profileMissing) }
    peripheral.discoverCharacteristics(
      [CBUUID(string: profile.writeUuid), CBUUID(string: profile.notifyUuid)], for: service)
  }

  func peripheral(
    _ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?
  ) {
    guard peripheral === self.peripheral else { return }
    logGatt(
      "characteristics",
      (service.characteristics ?? []).map { "\($0.uuid.uuidString)/\($0.properties.rawValue)" }.joined(separator: " "),
      error: error)
    guard error == nil else { return close(.connectFailed) }
    func characteristic(_ id: String) -> CBCharacteristic? {
      service.characteristics?.first { $0.uuid == CBUUID(string: id) }
    }
    guard let write = characteristic(profile.writeUuid), let notify = characteristic(profile.notifyUuid)
    else { return close(.profileMissing) }
    writeCharacteristic = write
    peripheral.setNotifyValue(true, for: notify)
  }

  func peripheral(
    _ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic,
    error: Error?
  ) {
    guard peripheral === self.peripheral else { return }
    logGatt("subscribed", "notifying \(characteristic.isNotifying)", error: error)
    guard error == nil, characteristic.isNotifying else { return close(.connectFailed) }
    listener?.onTransportReady()
  }

  func peripheral(
    _ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?
  ) {
    guard peripheral === self.peripheral, error == nil, let value = characteristic.value else { return }
    listener?.onTransportBytes([UInt8](value))
  }

  func peripheral(_ peripheral: CBPeripheral, didReadRSSI RSSI: NSNumber, error: Error?) {
    guard peripheral === self.peripheral, error == nil else { return }
    listener?.onTransportRssi(RSSI.intValue)
  }
}
