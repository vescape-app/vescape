#if DEBUG
import CoreBluetooth
import Foundation
import VescapeCore

@MainActor
final class WatchSpikeBleClient: NSObject, ObservableObject {
  struct DiscoveredBoard: Identifiable, Equatable {
    let id: UUID
    let name: String
    let rssi: Int
  }

  enum ConnectionState: String {
    case idle
    case scanning
    case connecting
    case discovering
    case verifying
    case polling
    case reconnecting
    case error
  }

  private enum VerifyStage {
    case directTelemetry
    case pingCan
    case canTelemetry(Int)
    case directTelemetryRetry
    case readFirmware(BoardTransport)
  }

  private static let nusServiceUUID = CBUUID(nsuuid: VescUartUUIDs.service)
  private static let nusTxUUID = CBUUID(nsuuid: VescUartUUIDs.tx)
  private static let nusRxUUID = CBUUID(nsuuid: VescUartUUIDs.rx)

  private static let pollFloorMs: Int64 = 50
  private static let pollTimeoutMs: Int64 = 1_000
  private static let verifySettleDelaySec: TimeInterval = 0.15
  private static let probeTelemetryTimeoutSec: TimeInterval = 1.2
  private static let pingCanTimeoutSec: TimeInterval = 2.0
  private static let firmwareTimeoutSec: TimeInterval = 1.5
  private static let reconnectRetryDelaySec: TimeInterval = 1.5
  private static let cccdFallbackTimeoutSec: TimeInterval = 1.0
  private static let rssiPublishIntervalMs: Int64 = 500

  @Published private(set) var bluetoothStateLabel = "idle"
  @Published private(set) var isScanning = false
  @Published private(set) var connectionState: ConnectionState = .idle
  @Published private(set) var discoveredBoards: [DiscoveredBoard] = []
  @Published private(set) var selectedBoardId: UUID?
  @Published private(set) var selectedBoardName: String?

  var onVerified: ((String, BoardTransport, String?, String?, Int64) -> Void)?
  var onPollingStarted: ((Int64) -> Void)?
  var onTelemetry: ((RefloatTelemetry, Int64) -> Void)?
  var onPollTimeout: (() -> Void)?
  var onUnexpectedDisconnect: ((String) -> Void)?
  var onError: ((String) -> Void)?

  var isPolling: Bool { connectionState == .polling }
  var hasSelectedPeripheral: Bool { selectedPeripheral != nil }

  private var central: CBCentralManager?
  private var peripheralsById: [UUID: CBPeripheral] = [:]
  private var lastRssiPublishAtMs: [UUID: Int64] = [:]

  private var pendingScan = false
  private var pendingConnectId: UUID?
  private var pendingReconnect = false

  private var selectedPeripheral: CBPeripheral?
  private var txChar: CBCharacteristic?
  private var writeType: CBCharacteristicWriteType = .withoutResponse
  private let writeQueue = VescWriteQueue()
  private let reassembler = VescPacketReassembler()
  private var linkUp = false
  private var gattReady = false
  private var pendingNotifyEnables = 0
  private var intentionalDisconnect = false
  private var autoReconnect = false

  private var tapToVerifyStartMs: Int64 = 0
  private var resolvedTransport: BoardTransport?
  private var verifiedControllerId: String?
  private var verifyStage: VerifyStage?
  private var canProbeQueue: [Int] = []
  private var firmwareRetryCount = 0

  private var inFlightPollToken: Int?
  private var pollSequence = 0
  private var lastPollSentAtMs: Int64 = 0

  private var cccdTimeoutWork: DispatchWorkItem?
  private var verifyWork: DispatchWorkItem?
  private var pollTimeoutWork: DispatchWorkItem?
  private var pollNextWork: DispatchWorkItem?
  private var reconnectWork: DispatchWorkItem?

  func startScan() {
    let manager = ensureCentral()
    isScanning = true
    connectionState = selectedPeripheral == nil ? .scanning : connectionState
    updateBluetoothStateLabel(manager.state)
    guard manager.state == .poweredOn else {
      pendingScan = true
      if manager.state == .unsupported || manager.state == .unauthorized || manager.state == .poweredOff {
        onError?("BLE: \(bluetoothStateLabel)")
      }
      return
    }
    beginScan(manager)
  }

  func stopScan() {
    isScanning = false
    pendingScan = false
    central?.stopScan()
    if connectionState == .scanning {
      connectionState = .idle
    }
  }

  func selectAndConnect(boardId: UUID) {
    let manager = ensureCentral()
    stopScan()
    cancelAllTimers()
    resetLinkState()
    if let existing = selectedPeripheral, existing.identifier != boardId {
      intentionalDisconnect = true
      manager.cancelPeripheralConnection(existing)
    }

    selectedBoardId = boardId
    selectedBoardName = discoveredBoards.first(where: { $0.id == boardId })?.name ?? boardId.uuidString
    resolvedTransport = nil
    verifiedControllerId = nil
    autoReconnect = true
    tapToVerifyStartMs = Self.monotonicNowMs()
    connectionState = .connecting

    guard manager.state == .poweredOn else {
      pendingConnectId = boardId
      updateBluetoothStateLabel(manager.state)
      onError?("BLE: \(bluetoothStateLabel)")
      return
    }
    connectPeripheral(id: boardId, using: manager)
  }

  func reconnectIfNeeded() {
    guard let boardId = selectedBoardId else { return }
    let manager = ensureCentral()
    autoReconnect = true
    if linkUp && gattReady {
      if resolvedTransport != nil && connectionState != .polling {
        startPollingLoop()
      }
      return
    }
    guard manager.state == .poweredOn else {
      pendingReconnect = true
      return
    }
    connectionState = resolvedTransport == nil ? .connecting : .reconnecting
    connectPeripheral(id: boardId, using: manager)
  }

  func disconnectAndStop() {
    autoReconnect = false
    pendingScan = false
    pendingConnectId = nil
    pendingReconnect = false
    stopScan()
    cancelAllTimers()
    resetLinkState()
    if let peripheral = selectedPeripheral, let manager = central {
      intentionalDisconnect = true
      manager.cancelPeripheralConnection(peripheral)
    }
    connectionState = .idle
  }

  private func ensureCentral() -> CBCentralManager {
    if let central { return central }
    let manager = CBCentralManager(delegate: self, queue: .main)
    central = manager
    updateBluetoothStateLabel(manager.state)
    return manager
  }

  private func beginScan(_ manager: CBCentralManager) {
    let connected = manager.retrieveConnectedPeripherals(withServices: [Self.nusServiceUUID])
    for peripheral in connected {
      recordDiscovered(peripheral: peripheral, name: peripheral.name, rssi: -50, forcePublish: true)
    }
    manager.scanForPeripherals(
      withServices: [Self.nusServiceUUID],
      options: [CBCentralManagerScanOptionAllowDuplicatesKey: true]
    )
  }

  private func connectPeripheral(id: UUID, using manager: CBCentralManager) {
    let candidate = peripheralsById[id]
      ?? manager.retrievePeripherals(withIdentifiers: [id]).first
      ?? manager.retrieveConnectedPeripherals(withServices: [Self.nusServiceUUID]).first(where: { $0.identifier == id })

    guard let peripheral = candidate else {
      connectionState = .error
      onError?("BLE: peripheral unavailable")
      return
    }
    peripheralsById[id] = peripheral
    selectedPeripheral = peripheral
    peripheral.delegate = self
    intentionalDisconnect = false
    manager.connect(peripheral, options: nil)
  }

  private func recordDiscovered(peripheral: CBPeripheral, name: String?, rssi: Int, forcePublish: Bool) {
    let id = peripheral.identifier
    peripheralsById[id] = peripheral
    let resolvedName: String
    if let name, !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      resolvedName = name
    } else if let existing = discoveredBoards.first(where: { $0.id == id }) {
      resolvedName = existing.name
    } else {
      resolvedName = "VESC \(id.uuidString.prefix(6))"
    }

    let nowMs = Self.monotonicNowMs()
    let isNew = !discoveredBoards.contains(where: { $0.id == id })
    if !isNew && !forcePublish {
      let last = lastRssiPublishAtMs[id] ?? 0
      if nowMs - last < Self.rssiPublishIntervalMs { return }
    }
    lastRssiPublishAtMs[id] = nowMs

    let entry = DiscoveredBoard(id: id, name: resolvedName, rssi: rssi)
    if let idx = discoveredBoards.firstIndex(where: { $0.id == id }) {
      discoveredBoards[idx] = entry
    } else {
      discoveredBoards.append(entry)
    }
    discoveredBoards.sort { $0.rssi > $1.rssi }
  }

  private func updateBluetoothStateLabel(_ state: CBManagerState) {
    switch state {
    case .unknown: bluetoothStateLabel = "unknown"
    case .resetting: bluetoothStateLabel = "resetting"
    case .unsupported: bluetoothStateLabel = "unsupported"
    case .unauthorized: bluetoothStateLabel = "unauthorized"
    case .poweredOff: bluetoothStateLabel = "powered off"
    case .poweredOn: bluetoothStateLabel = "on"
    @unknown default: bluetoothStateLabel = "unknown"
    }
  }

  private func resetLinkState() {
    linkUp = false
    gattReady = false
    txChar = nil
    pendingNotifyEnables = 0
    verifyStage = nil
    canProbeQueue.removeAll()
    inFlightPollToken = nil
    writeQueue.clear()
    reassembler.reset()
  }

  private func cancelAllTimers() {
    cccdTimeoutWork?.cancel()
    cccdTimeoutWork = nil
    verifyWork?.cancel()
    verifyWork = nil
    pollTimeoutWork?.cancel()
    pollTimeoutWork = nil
    pollNextWork?.cancel()
    pollNextWork = nil
    reconnectWork?.cancel()
    reconnectWork = nil
  }

  private func resolveGattReady() {
    cccdTimeoutWork?.cancel()
    cccdTimeoutWork = nil
    guard linkUp, txChar != nil, !gattReady else { return }
    gattReady = true
    reassembler.reset()
    writeQueue.clear()

    if resolvedTransport != nil {
      startPollingLoop()
      return
    }

    connectionState = .verifying
    scheduleVerifyAfter(Self.verifySettleDelaySec) { [weak self] in
      self?.beginVerificationStage(.directTelemetry)
    }
  }

  private func beginVerificationStage(_ stage: VerifyStage) {
    guard linkUp, gattReady else { return }
    verifyStage = stage
    writeQueue.clear()
    switch stage {
    case .directTelemetry:
      sendReadOnlyPayload(Self.refloatTelemetryPayload(transport: .direct))
      scheduleVerifyAfter(Self.probeTelemetryTimeoutSec) { [weak self] in
        self?.beginVerificationStage(.pingCan)
      }
    case .pingCan:
      canProbeQueue.removeAll()
      sendReadOnlyPayload([UInt8(COMM_PING_CAN)])
      scheduleVerifyAfter(Self.pingCanTimeoutSec) { [weak self] in
        guard let self else { return }
        if !self.canProbeQueue.isEmpty {
          self.beginVerificationStage(.canTelemetry(self.canProbeQueue.removeFirst()))
        } else {
          self.beginVerificationStage(.directTelemetryRetry)
        }
      }
    case .canTelemetry(let canId):
      sendReadOnlyPayload(Self.refloatTelemetryPayload(transport: .can(canId)))
      scheduleVerifyAfter(Self.probeTelemetryTimeoutSec) { [weak self] in
        guard let self else { return }
        if !self.canProbeQueue.isEmpty {
          self.beginVerificationStage(.canTelemetry(self.canProbeQueue.removeFirst()))
        } else {
          self.beginVerificationStage(.directTelemetryRetry)
        }
      }
    case .directTelemetryRetry:
      sendReadOnlyPayload(Self.refloatTelemetryPayload(transport: .direct))
      scheduleVerifyAfter(Self.firmwareTimeoutSec) { [weak self] in
        guard let self else { return }
        self.verifyStage = nil
        self.connectionState = .error
        self.onError?("BLE: no Refloat telemetry reply on direct or CAN")
      }
    case .readFirmware(let transport):
      firmwareRetryCount = 0
      sendFirmwareRequest(transport: transport)
    }
  }

  private func sendFirmwareRequest(transport: BoardTransport) {
    guard linkUp, gattReady else { return }
    writeQueue.clear()
    sendReadOnlyPayload(transport.frame([UInt8(COMM_FW_VERSION)]))
    scheduleVerifyAfter(Self.firmwareTimeoutSec) { [weak self] in
      guard let self else { return }
      if self.firmwareRetryCount < 1 {
        self.firmwareRetryCount += 1
        self.sendFirmwareRequest(transport: transport)
      } else {
        self.verifyStage = nil
        self.resolvedTransport = transport
        let verifyMs = max(0, Self.monotonicNowMs() - self.tapToVerifyStartMs)
        self.onError?("BLE: COMM_FW_VERSION timed out")
        self.onVerified?(self.selectedBoardName ?? "Board", transport, nil, nil, verifyMs)
        self.startPollingLoop()
      }
    }
  }

  private func scheduleVerifyAfter(_ seconds: TimeInterval, block: @escaping () -> Void) {
    verifyWork?.cancel()
    let work = DispatchWorkItem(block: block)
    verifyWork = work
    DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
  }

  private func startPollingLoop() {
    verifyWork?.cancel()
    verifyWork = nil
    verifyStage = nil
    pollTimeoutWork?.cancel()
    pollTimeoutWork = nil
    pollNextWork?.cancel()
    pollNextWork = nil
    inFlightPollToken = nil

    guard linkUp, gattReady, resolvedTransport != nil else { return }
    connectionState = .polling
    onPollingStarted?(Self.monotonicNowMs())
    sendNextPollIfIdle()
  }

  private func sendNextPollIfIdle() {
    guard linkUp, gattReady, connectionState == .polling, inFlightPollToken == nil, let transport = resolvedTransport else {
      return
    }
    pollSequence += 1
    let token = pollSequence
    inFlightPollToken = token
    lastPollSentAtMs = Self.monotonicNowMs()

    sendReadOnlyPayload(Self.refloatTelemetryPayload(transport: transport))

    pollTimeoutWork?.cancel()
    let timeout = DispatchWorkItem { [weak self] in
      guard let self, self.inFlightPollToken == token else { return }
      self.inFlightPollToken = nil
      self.writeQueue.clear()
      self.onPollTimeout?()
      self.sendNextPollIfIdle()
    }
    pollTimeoutWork = timeout
    DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(Int(Self.pollTimeoutMs)), execute: timeout)
  }

  private func handlePacket(_ payload: [UInt8]) {
    guard !payload.isEmpty else { return }
    let nowMs = Self.monotonicNowMs()

    if let stage = verifyStage {
      handleVerificationPacket(payload, stage: stage, nowMs: nowMs)
      return
    }

    guard connectionState == .polling, let transport = resolvedTransport else { return }
    guard let telemetry = Self.decodeTelemetry(payload: payload, transport: transport, nowMs: nowMs) else {
      return
    }
    pollTimeoutWork?.cancel()
    pollTimeoutWork = nil
    inFlightPollToken = nil
    onTelemetry?(telemetry, nowMs)

    let elapsed = max(0, nowMs - lastPollSentAtMs)
    let delayMs = max(0, Self.pollFloorMs - elapsed)
    pollNextWork?.cancel()
    if delayMs == 0 {
      sendNextPollIfIdle()
    } else {
      let next = DispatchWorkItem { [weak self] in
        self?.sendNextPollIfIdle()
      }
      pollNextWork = next
      DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(Int(delayMs)), execute: next)
    }
  }

  private func handleVerificationPacket(_ payload: [UInt8], stage: VerifyStage, nowMs: Int64) {
    switch stage {
    case .directTelemetry, .directTelemetryRetry:
      if Self.decodeTelemetry(payload: payload, transport: .direct, nowMs: nowMs) != nil {
        verifyWork?.cancel()
        beginVerificationStage(.readFirmware(.direct))
      }
    case .pingCan:
      guard Int(payload[0]) == COMM_PING_CAN else { return }
      let responders = payload.dropFirst().map(Int.init)
      let candidates = TransportDetection.candidatesToProbe(responders).compactMap(\.canId)
      canProbeQueue = candidates
      verifyWork?.cancel()
      if !canProbeQueue.isEmpty {
        beginVerificationStage(.canTelemetry(canProbeQueue.removeFirst()))
      } else {
        beginVerificationStage(.directTelemetryRetry)
      }
    case .canTelemetry(let canId):
      let transport = BoardTransport.can(canId)
      if Self.decodeTelemetry(payload: payload, transport: transport, nowMs: nowMs) != nil {
        verifyWork?.cancel()
        beginVerificationStage(.readFirmware(transport))
      }
    case .readFirmware(let transport):
      guard let parsed = Self.decodeFirmware(payload: payload, transport: transport) else { return }
      verifyWork?.cancel()
      verifyStage = nil
      resolvedTransport = transport
      verifiedControllerId = parsed.controllerId
      let verifyMs = max(0, nowMs - tapToVerifyStartMs)
      if parsed.controllerId == nil {
        onError?("BLE: controllerId missing or all-zero in COMM_FW_VERSION")
      }
      onVerified?(selectedBoardName ?? "Board", transport, parsed.firmwareVersion, parsed.controllerId, verifyMs)
      startPollingLoop()
    }
  }

  private static func refloatTelemetryPayload(transport: BoardTransport) -> [UInt8] {
    transport.frame([UInt8(COMM_CUSTOM_APP_DATA), UInt8(REFLOAT_MAGIC), UInt8(REFLOAT_GET_ALLDATA), 3])
  }

  private static func decodeTelemetry(
    payload: [UInt8],
    transport: BoardTransport,
    nowMs: Int64
  ) -> RefloatTelemetry? {
    if Int(payload[0]) == COMM_CUSTOM_APP_DATA {
      return parseRefloatGetAllData(payload: payload, avgLatency: nil, packetAt: nowMs, pullRateHz: nil)
    }
    if payload.count >= 3, Int(payload[0]) == COMM_FORWARD_CAN, Int(payload[2]) == COMM_CUSTOM_APP_DATA {
      if case .can(let canId) = transport, Int(payload[1]) != canId { return nil }
      return parseRefloatGetAllData(payload: Array(payload[2...]), avgLatency: nil, packetAt: nowMs, pullRateHz: nil)
    }
    return nil
  }

  private static func decodeFirmware(
    payload: [UInt8],
    transport: BoardTransport
  ) -> (firmwareVersion: String?, controllerId: String?)? {
    let unwrapped: [UInt8]
    if Int(payload[0]) == COMM_FW_VERSION {
      unwrapped = payload
    } else if payload.count >= 3, Int(payload[0]) == COMM_FORWARD_CAN, Int(payload[2]) == COMM_FW_VERSION {
      if case .can(let canId) = transport, Int(payload[1]) != canId { return nil }
      unwrapped = Array(payload[2...])
    } else {
      return nil
    }
    return (
      firmwareVersion: parseFwVersion(payload: unwrapped),
      controllerId: parseFwControllerId(payload: payload)
    )
  }

  private func sendReadOnlyPayload(_ payload: [UInt8]) {
    guard linkUp, selectedPeripheral != nil, txChar != nil else { return }
    writeQueue.enqueueNormal(VescPacketCodec.encode(payload))
    drainWriteQueue()
  }

  private func drainWriteQueue() {
    guard linkUp, let peripheral = selectedPeripheral, let txChar else { return }
    writeQueue.setChunkLimit(peripheral.maximumWriteValueLength(for: .withoutResponse))
    while true {
      if writeType == .withoutResponse, !peripheral.canSendWriteWithoutResponse {
        return
      }
      guard let write = writeQueue.startNext() else { return }
      peripheral.writeValue(Data(write.bytes), for: txChar, type: writeType)
      if writeType == .withResponse { return }
      writeQueue.completeInFlight()
    }
  }

  private func scheduleReconnect(after seconds: TimeInterval) {
    guard autoReconnect, let boardId = selectedBoardId else { return }
    reconnectWork?.cancel()
    let work = DispatchWorkItem { [weak self] in
      guard let self, self.autoReconnect, let manager = self.central else { return }
      guard manager.state == .poweredOn else {
        self.pendingReconnect = true
        return
      }
      self.connectionState = .reconnecting
      self.connectPeripheral(id: boardId, using: manager)
    }
    reconnectWork = work
    if seconds <= 0 {
      work.perform()
    } else {
      DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
    }
  }

  private static func monotonicNowMs() -> Int64 {
    Int64(ProcessInfo.processInfo.systemUptime * 1_000)
  }
}

extension WatchSpikeBleClient: CBCentralManagerDelegate {
  nonisolated func centralManagerDidUpdateState(_ central: CBCentralManager) {
    MainActor.assumeIsolated {
      updateBluetoothStateLabel(central.state)
      switch central.state {
      case .poweredOn:
        if pendingScan {
          pendingScan = false
          beginScan(central)
        }
        if let connectId = pendingConnectId {
          pendingConnectId = nil
          connectPeripheral(id: connectId, using: central)
        }
        if pendingReconnect {
          pendingReconnect = false
          scheduleReconnect(after: 0)
        }
      case .poweredOff, .unauthorized, .unsupported:
        if linkUp {
          cancelAllTimers()
          resetLinkState()
          onUnexpectedDisconnect?("Bluetooth \(bluetoothStateLabel)")
          if autoReconnect {
            pendingReconnect = true
            connectionState = .reconnecting
          }
        } else if isScanning || pendingConnectId != nil {
          onError?("BLE: \(bluetoothStateLabel)")
        }
      default:
        break
      }
    }
  }

  nonisolated func centralManager(
    _ central: CBCentralManager,
    didDiscover peripheral: CBPeripheral,
    advertisementData: [String: Any],
    rssi RSSI: NSNumber
  ) {
    let advertisedName = (advertisementData[CBAdvertisementDataLocalNameKey] as? String) ?? peripheral.name
    let rssiValue = RSSI.intValue
    MainActor.assumeIsolated {
      recordDiscovered(peripheral: peripheral, name: advertisedName, rssi: rssiValue, forcePublish: false)
    }
  }

  nonisolated func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
    MainActor.assumeIsolated {
      guard peripheral === selectedPeripheral else { return }
      linkUp = true
      gattReady = false
      intentionalDisconnect = false
      connectionState = .discovering
      peripheral.discoverServices([Self.nusServiceUUID])
    }
  }

  nonisolated func centralManager(
    _ central: CBCentralManager,
    didFailToConnect peripheral: CBPeripheral,
    error: Error?
  ) {
    let message = error?.localizedDescription ?? "connect failed"
    MainActor.assumeIsolated {
      guard peripheral === selectedPeripheral else { return }
      onError?("BLE connect: \(message)")
      if autoReconnect {
        connectionState = .reconnecting
        scheduleReconnect(after: Self.reconnectRetryDelaySec)
      } else {
        connectionState = .error
      }
    }
  }

  nonisolated func centralManager(
    _ central: CBCentralManager,
    didDisconnectPeripheral peripheral: CBPeripheral,
    error: Error?
  ) {
    let message = error?.localizedDescription ?? "link lost"
    MainActor.assumeIsolated {
      guard peripheral === selectedPeripheral else { return }
      let wasIntentional = intentionalDisconnect
      intentionalDisconnect = false
      cancelAllTimers()
      resetLinkState()
      if wasIntentional {
        connectionState = .idle
        return
      }
      onUnexpectedDisconnect?(message)
      if autoReconnect {
        connectionState = .reconnecting
        scheduleReconnect(after: 0)
      } else {
        connectionState = .idle
      }
    }
  }
}

extension WatchSpikeBleClient: CBPeripheralDelegate {
  nonisolated func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
    let errText = error?.localizedDescription
    MainActor.assumeIsolated {
      guard linkUp, peripheral === selectedPeripheral else { return }
      if let errText {
        onError?("BLE services: \(errText)")
        return
      }
      guard let service = peripheral.services?.first(where: { $0.uuid == Self.nusServiceUUID }) else {
        onError?("BLE: NUS service not found")
        return
      }
      peripheral.discoverCharacteristics([Self.nusTxUUID, Self.nusRxUUID], for: service)
    }
  }

  nonisolated func peripheral(
    _ peripheral: CBPeripheral,
    didDiscoverCharacteristicsFor service: CBService,
    error: Error?
  ) {
    let errText = error?.localizedDescription
    MainActor.assumeIsolated {
      guard linkUp, peripheral === selectedPeripheral else { return }
      if let errText {
        onError?("BLE chars: \(errText)")
        return
      }
      let chars = service.characteristics ?? []
      guard
        let tx = chars.first(where: { $0.uuid == Self.nusTxUUID }),
        let rx = chars.first(where: { $0.uuid == Self.nusRxUUID })
      else {
        onError?("BLE: NUS characteristics missing")
        return
      }
      txChar = tx
      writeType = tx.properties.contains(.write) ? .withResponse : .withoutResponse

      let notifiers = [rx, tx].filter { $0.properties.contains(.notify) || $0.properties.contains(.indicate) }
      guard !notifiers.isEmpty else {
        onError?("BLE: no notifying NUS characteristic")
        return
      }
      pendingNotifyEnables = notifiers.count
      for char in notifiers {
        peripheral.setNotifyValue(true, for: char)
      }
      cccdTimeoutWork?.cancel()
      let fallback = DispatchWorkItem { [weak self] in
        self?.resolveGattReady()
      }
      cccdTimeoutWork = fallback
      DispatchQueue.main.asyncAfter(deadline: .now() + Self.cccdFallbackTimeoutSec, execute: fallback)
    }
  }

  nonisolated func peripheral(
    _ peripheral: CBPeripheral,
    didUpdateNotificationStateFor characteristic: CBCharacteristic,
    error: Error?
  ) {
    MainActor.assumeIsolated {
      guard linkUp, peripheral === selectedPeripheral else { return }
      guard pendingNotifyEnables > 0 else { return }
      pendingNotifyEnables -= 1
      if pendingNotifyEnables == 0 {
        resolveGattReady()
      }
    }
  }

  nonisolated func peripheral(
    _ peripheral: CBPeripheral,
    didWriteValueFor characteristic: CBCharacteristic,
    error: Error?
  ) {
    let failed = error != nil
    MainActor.assumeIsolated {
      guard linkUp, peripheral === selectedPeripheral, characteristic.uuid == Self.nusTxUUID else { return }
      writeQueue.completeInFlight(failed: failed)
      drainWriteQueue()
    }
  }

  nonisolated func peripheralIsReady(toSendWriteWithoutResponse peripheral: CBPeripheral) {
    MainActor.assumeIsolated {
      guard linkUp, peripheral === selectedPeripheral else { return }
      drainWriteQueue()
    }
  }

  nonisolated func peripheral(
    _ peripheral: CBPeripheral,
    didUpdateValueFor characteristic: CBCharacteristic,
    error: Error?
  ) {
    guard let data = characteristic.value else { return }
    let bytes = [UInt8](data)
    let uuid = characteristic.uuid
    MainActor.assumeIsolated {
      guard linkUp, peripheral === selectedPeripheral else { return }
      guard uuid == Self.nusRxUUID || uuid == Self.nusTxUUID else { return }
      for packet in reassembler.feed(bytes) {
        handlePacket(packet)
      }
    }
  }
}
#endif
