#if DEBUG
import AVFoundation
import CoreLocation
import Foundation
import HealthKit
import VescapeCore
import WatchConnectivity
import WatchKit
import os

@MainActor
final class WatchSpikeNavigation: ObservableObject {
  static let shared = WatchSpikeNavigation()
  @Published var isPresented = ProcessInfo.processInfo.arguments.contains("--spike")

  func open() { isPresented = true }
  func close() { isPresented = false }
}

@MainActor
final class WatchSpikeHarness: NSObject, ObservableObject {
  static let cueIntervalSeconds: TimeInterval = 15
  static let testFileSizeBytes = 4 * 1_024 * 1_024
  private static let log = Logger(subsystem: "app.vescape.watch", category: "WatchSpike")

  let ble = WatchSpikeBleClient()

  @Published private(set) var snapshot: WatchSpikeRunSnapshot
  @Published private(set) var lastSavedRun: WatchSpikeRunSnapshot?
  @Published private(set) var previousSavedRun: WatchSpikeRunSnapshot?
  @Published private(set) var hasSessionRun = false
  @Published private(set) var storageError: String?
  @Published private(set) var isRunning = false
  @Published private(set) var isSendingFile = false
  @Published private(set) var summaryDeliveryNote: String?
  @Published var beepEnabled = true {
    didSet {
      metrics.beepEnabled = beepEnabled
      refreshSnapshot()
    }
  }
  @Published var hapticEnabled = true {
    didSet {
      metrics.hapticEnabled = hapticEnabled
      refreshSnapshot()
    }
  }

  var primaryExportSelection: WatchSpikeExportSelection {
    runStore.primaryExportTarget(currentSnapshot: snapshot)
  }

  var hasPreRunLiveData: Bool {
    !hasSessionRun
      && (snapshot.controllerId != nil
        || snapshot.boardName != nil
        || snapshot.fileSizeBytes != nil
        || snapshot.lastError != nil
        || storageError != nil)
  }

  private var metrics = WatchSpikeMetrics()
  private var runStore = WatchSpikeRunStore()
  private let healthStore = HKHealthStore()
  private var workoutSession: HKWorkoutSession?
  private var workoutBuilder: HKLiveWorkoutBuilder?
  private var locationManager: CLLocationManager?
  private var gpsStartWallDate = Date()

  private var periodicTimer: Timer?
  private var activePlayer: AVAudioPlayer?
  private static let beepWavData = makeBeepWavData()
  private var pendingTempFiles: [String: URL] = [:]
  private var lastSummarySentAtWallMs: Int64 = 0

  override init() {
    let initial = WatchSpikeMetrics()
    self.snapshot = initial.snapshot(
      nowMs: WatchSpikeClock.monotonicNowMs(),
      wallClockMs: WatchSpikeClock.wallClockMs()
    )
    super.init()

    WKInterfaceDevice.current().isBatteryMonitoringEnabled = true
    metrics.watchModel = Self.hardwareModelIdentifier()
    metrics.watchOsVersion = WKInterfaceDevice.current().systemVersion
    metrics.updateBattery(Self.currentBatteryPercent())

    syncPublishedRunStore()
    if let storeError = runStore.lastError {
      metrics.lastError = storeError
    }
    bindBleCallbacks()
    bindWatchConnectivityCallbacks()
    refreshSnapshot()
  }

  func startRun() {
    guard !isRunning else { return }
    let nowMs = WatchSpikeClock.monotonicNowMs()
    let battery = Self.currentBatteryPercent()

    isRunning = true
    summaryDeliveryNote = nil
    metrics.beepEnabled = beepEnabled
    metrics.hapticEnabled = hapticEnabled
    metrics.workoutState = "requesting permissions"
    metrics.startRun(nowMs: nowMs, batteryPercent: battery, bleAlreadyPolling: ble.isPolling)
    refreshSnapshot()
    if !runStore.beginNewRun(snapshot), let error = runStore.lastError {
      metrics.lastError = error
      refreshSnapshot()
    }
    syncPublishedRunStore()

    startLocationTracking()
    requestPermissionsAndStartWorkout()
    if ble.hasSelectedBoard {
      ble.reconnectIfNeeded()
    }
    startPeriodicTimer()
  }

  func stopRun() {
    guard isRunning else { return }
    let nowMs = WatchSpikeClock.monotonicNowMs()
    isRunning = false

    periodicTimer?.invalidate()
    periodicTimer = nil
    stopLocationTracking()
    stopAndDiscardWorkout()
    ble.disconnectAndStop()

    metrics.stopRun(nowMs: nowMs, batteryPercent: Self.currentBatteryPercent())
    refreshSnapshot()
    persistCurrentRunIfActive()
    sendAndLogSummary()
  }

  func handleScenePhaseChanged(isBackground: Bool) {
    if isRunning && isBackground {
      refreshSnapshot()
      persistCurrentRunIfActive()
    }
  }

  func refreshSnapshot() {
    metrics.updateBattery(Self.currentBatteryPercent())
    snapshot = metrics.snapshot(
      nowMs: WatchSpikeClock.monotonicNowMs(),
      wallClockMs: WatchSpikeClock.wallClockMs()
    )
  }

  func sendTestFile() {
    guard !isSendingFile else { return }
    guard WCSession.isSupported() else {
      metrics.fileStatus = "WCSession unsupported"
      metrics.lastError = "File: WCSession unsupported"
      refreshSnapshot()
      return
    }
    let session = WCSession.default
    guard session.activationState == .activated else {
      metrics.fileStatus = "WCSession not active"
      metrics.lastError = "File: WCSession not activated"
      refreshSnapshot()
      return
    }

    isSendingFile = true
    let transferId = UUID().uuidString
    let byteCount = Self.testFileSizeBytes
    let sentWallMs = WatchSpikeClock.wallClockMs()
    metrics.beginFileTransfer(
      id: transferId,
      sizeBytes: byteCount,
      nowMs: WatchSpikeClock.monotonicNowMs(),
      wallClockMs: sentWallMs
    )
    refreshSnapshot()

    Task.detached(priority: .utility) { [weak self] in
      let url = FileManager.default.temporaryDirectory.appendingPathComponent("watch-spike-\(transferId).bin")
      do {
        try Self.writeDeterministicFile(to: url, sizeBytes: byteCount)
        let metadata: [String: Any] = [
          WatchSpikeWire.fileTransferKey: true,
          WatchSpikeWire.transferIdKey: transferId,
          WatchSpikeWire.expectedBytesKey: byteCount,
          WatchSpikeWire.sentAtWallMsKey: sentWallMs,
        ]
        await MainActor.run {
          guard let self else { return }
          self.pendingTempFiles[transferId] = url
          WCSession.default.transferFile(url, metadata: metadata)
          Self.log.notice("[WatchSpike] started transferFile id=\(transferId, privacy: .public) bytes=\(byteCount)")
          self.isSendingFile = false
          self.refreshSnapshot()
          self.persistCurrentRunIfActive()
        }
      } catch {
        // intentional-suppression: temp file cleanup after failed generation is best-effort.
        try? FileManager.default.removeItem(at: url)
        await MainActor.run {
          guard let self else { return }
          self.isSendingFile = false
          _ = self.metrics.recordFileTransferFinished(id: transferId, errorMessage: error.localizedDescription)
          self.refreshSnapshot()
          self.persistCurrentRunIfActive()
        }
      }
    }
  }

  func sendAndLogSummary() {
    refreshSnapshot()
    let selection = primaryExportSelection
    sendAndLogSummary(selection.snapshot, label: selection.kind.label)
  }

  func sendAndLogSummary(_ target: WatchSpikeRunSnapshot, label: String) {
    let text = target.formattedSummary()
    Self.log.notice("\n\(text, privacy: .public)")
    print(text)

    guard WCSession.isSupported(), WCSession.default.activationState == .activated else {
      summaryDeliveryNote = "\(label): logged locally (WCSession inactive)"
      return
    }
    let sentAtWallMs = nextSummarySentAtWallMs()
    let summaryId = UUID().uuidString
    var payload: [String: Any] = [
      WatchSpikeWire.summaryKey: text,
      WatchSpikeWire.summarySentAtWallMsKey: sentAtWallMs,
      WatchSpikeWire.summaryIdKey: summaryId,
    ]
    do {
      payload[WatchSpikeWire.summaryJsonKey] = try JSONEncoder().encode(target)
    } catch {
      Self.log.warning("[WatchSpike] failed to encode summary json: \(error.localizedDescription, privacy: .public)")
    }
    WCSession.default.transferUserInfo(payload)
    if WCSession.default.isReachable {
      WCSession.default.sendMessage(payload, replyHandler: nil, errorHandler: nil)
      summaryDeliveryNote = "\(label): logged + sent"
    } else {
      summaryDeliveryNote = "\(label): logged + queued"
    }
  }

  private func nextSummarySentAtWallMs() -> Int64 {
    let next = max(WatchSpikeClock.wallClockMs(), lastSummarySentAtWallMs + 1)
    lastSummarySentAtWallMs = next
    return next
  }

  private func bindBleCallbacks() {
    ble.onVerified = { [weak self] name, transport, fwVersion, controllerId, verifyMs in
      guard let self else { return }
      self.metrics.boardName = name
      switch transport {
      case .direct: self.metrics.transportLabel = "direct"
      case .can(let canId): self.metrics.transportLabel = "CAN \(canId)"
      }
      self.metrics.firmwareVersion = fwVersion
      self.metrics.controllerId = controllerId
      self.metrics.connectVerifyMs = verifyMs
      Self.log.notice(
        "[WatchSpike] verified board=\(name, privacy: .public) transport=\(self.metrics.transportLabel ?? "", privacy: .public) controllerId=\(controllerId ?? "nil", privacy: .public) verifyMs=\(verifyMs)"
      )
      self.refreshSnapshot()
      self.persistCurrentRunIfActive()
    }

    ble.onPollingStarted = { [weak self] nowMs in
      guard let self else { return }
      self.metrics.markBlePollingStarted(nowMs: nowMs)
      self.refreshSnapshot()
    }

    ble.onTelemetry = { [weak self] _, nowMs in
      guard let self else { return }
      self.metrics.recordTelemetry(nowMs: nowMs)
    }

    ble.onPollTimeout = { [weak self] in
      self?.metrics.recordTelemetryTimeout()
    }

    ble.onUnexpectedDisconnect = { [weak self] message in
      guard let self else { return }
      self.metrics.recordBleDisconnect()
      self.metrics.lastError = "BLE disconnect: \(message)"
      Self.log.warning("[WatchSpike] BLE disconnect: \(message, privacy: .public)")
      self.refreshSnapshot()
      self.persistCurrentRunIfActive()
    }

    ble.onForcedReconnect = { [weak self] message in
      guard let self else { return }
      self.metrics.recordBleForcedReconnect()
      self.metrics.lastError = message
      Self.log.warning("[WatchSpike] BLE forced reconnect: \(message, privacy: .public)")
      self.refreshSnapshot()
      self.persistCurrentRunIfActive()
    }

    ble.onError = { [weak self] message in
      guard let self else { return }
      self.metrics.lastError = message
      Self.log.warning("[WatchSpike] \(message, privacy: .public)")
      self.refreshSnapshot()
    }
  }

  private func bindWatchConnectivityCallbacks() {
    PhoneLink.shared.onSpikeAck = { [weak self] payload in
      guard let self else { return }
      guard let transferId = payload[WatchSpikeWire.transferIdKey] as? String else { return }
      let receivedBytes = (payload[WatchSpikeWire.receivedBytesKey] as? NSNumber)?.intValue ?? -1
      let sizeMatched = (payload[WatchSpikeWire.sizeMatchedKey] as? Bool) ?? false
      let errMsg = payload[WatchSpikeWire.errorKey] as? String
      let accepted = self.metrics.recordFileAck(
        id: transferId,
        receivedBytes: receivedBytes,
        sizeMatched: sizeMatched,
        errorMessage: errMsg,
        nowMs: WatchSpikeClock.monotonicNowMs()
      )
      if accepted {
        Self.log.notice(
          "[WatchSpike] file ack id=\(transferId, privacy: .public) bytes=\(receivedBytes) matched=\(sizeMatched) ackMs=\(self.metrics.fileAckMs ?? -1)"
        )
        self.refreshSnapshot()
        self.persistCurrentRunIfActive()
        return
      }
      if self.runStore.applyLateFileAck(
        id: transferId,
        receivedBytes: receivedBytes,
        sizeMatched: sizeMatched,
        errorMessage: errMsg,
        wallClockMs: WatchSpikeClock.wallClockMs()
      ) {
        if let error = self.runStore.lastError {
          self.metrics.lastError = error
          self.refreshSnapshot()
        }
        Self.log.notice(
          "[WatchSpike] late file ack applied to saved run id=\(transferId, privacy: .public) bytes=\(receivedBytes) matched=\(sizeMatched)"
        )
        self.syncPublishedRunStore()
      }
    }

    PhoneLink.shared.onSpikeFileTransferFinished = { [weak self] transfer, error in
      guard let self else { return }
      let transferId = transfer.file.metadata?[WatchSpikeWire.transferIdKey] as? String ?? ""
      if let local = self.pendingTempFiles.removeValue(forKey: transferId) {
        // intentional-suppression: temp file removal after transfer finishes is best-effort.
        try? FileManager.default.removeItem(at: local)
      }
      if self.metrics.recordFileTransferFinished(id: transferId, errorMessage: error?.localizedDescription) {
        self.refreshSnapshot()
        self.persistCurrentRunIfActive()
        return
      }
      if self.runStore.applyLateFileTransferFinished(
        id: transferId,
        errorMessage: error?.localizedDescription,
        wallClockMs: WatchSpikeClock.wallClockMs()
      ) {
        if let error = self.runStore.lastError {
          self.metrics.lastError = error
          self.refreshSnapshot()
        }
        self.syncPublishedRunStore()
      }
    }
  }

  private func requestPermissionsAndStartWorkout() {
    guard HKHealthStore.isHealthDataAvailable() else {
      metrics.workoutState = "unavailable"
      metrics.lastError = "HK: HealthKit unavailable"
      refreshSnapshot()
      return
    }
    let shareTypes: Set<HKSampleType> = [HKObjectType.workoutType()]
    healthStore.requestAuthorization(toShare: shareTypes, read: []) { [weak self] _, error in
      DispatchQueue.main.async {
        guard let self, self.isRunning else { return }
        if let error {
          self.metrics.lastError = "HK auth: \(error.localizedDescription)"
        }
        self.beginWorkoutSession()
      }
    }
  }

  private func beginWorkoutSession() {
    let config = HKWorkoutConfiguration()
    config.activityType = .skatingSports
    config.locationType = .outdoor
    do {
      let session = try HKWorkoutSession(healthStore: healthStore, configuration: config)
      let builder = session.associatedWorkoutBuilder()
      session.delegate = self
      workoutSession = session
      workoutBuilder = builder
      let startDate = Date()
      session.prepare()
      session.startActivity(with: startDate)
      builder.beginCollection(withStart: startDate) { [weak self] _, error in
        guard let error else { return }
        DispatchQueue.main.async {
          self?.metrics.lastError = "HK collect: \(error.localizedDescription)"
          self?.refreshSnapshot()
        }
      }
      metrics.workoutState = "starting"
      refreshSnapshot()
    } catch {
      metrics.workoutState = "error"
      metrics.lastError = "HK start: \(error.localizedDescription)"
      refreshSnapshot()
    }
  }

  private func stopAndDiscardWorkout() {
    let now = Date()
    workoutSession?.stopActivity(with: now)
    workoutSession?.end()
    workoutBuilder?.discardWorkout()
    workoutSession = nil
    workoutBuilder = nil
    metrics.workoutState = "discarded"
  }

  private func startLocationTracking() {
    let manager: CLLocationManager
    if let existing = locationManager {
      manager = existing
    } else {
      let created = CLLocationManager()
      created.delegate = self
      created.desiredAccuracy = kCLLocationAccuracyBest
      created.distanceFilter = kCLDistanceFilterNone
      created.activityType = .fitness
      let bgModes = Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String] ?? []
      if bgModes.contains("location") {
        created.allowsBackgroundLocationUpdates = true
      }
      locationManager = created
      manager = created
    }
    gpsStartWallDate = Date()
    let status = manager.authorizationStatus
    if status == .notDetermined {
      manager.requestWhenInUseAuthorization()
    } else if status == .authorizedWhenInUse || status == .authorizedAlways {
      manager.startUpdatingLocation()
    } else {
      metrics.lastError = "GPS: authorization denied"
    }
  }

  private func stopLocationTracking() {
    locationManager?.stopUpdatingLocation()
  }

  private func startPeriodicTimer() {
    periodicTimer?.invalidate()
    let timer = Timer(timeInterval: Self.cueIntervalSeconds, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.onPeriodicTick()
      }
    }
    RunLoop.main.add(timer, forMode: .common)
    periodicTimer = timer
  }

  private func onPeriodicTick() {
    guard isRunning else { return }
    metrics.updateBattery(Self.currentBatteryPercent())

    if beepEnabled {
      metrics.recordBeepAttempt()
      playBeep()
    }
    if hapticEnabled {
      metrics.recordHapticAttempt()
      WKInterfaceDevice.current().play(.notification)
    }

    refreshSnapshot()
    persistCurrentRunIfActive()
  }

  private func playBeep() {
    do {
      let audioSession = AVAudioSession.sharedInstance()
      try audioSession.setCategory(.playback, mode: .default, options: [.mixWithOthers])
      try audioSession.setActive(true)
      let player = try AVAudioPlayer(data: Self.beepWavData, fileTypeHint: AVFileType.wav.rawValue)
      player.delegate = self
      player.volume = 1.0
      activePlayer = player
      if !player.play() {
        metrics.recordBeepFailure()
        metrics.lastError = "Audio: play() returned false"
      }
    } catch {
      metrics.recordBeepFailure()
      metrics.lastError = "Audio: \(error.localizedDescription)"
    }
  }

  private func persistCurrentRunIfActive() {
    let isTracked = runStore.isTrackingRun(snapshot.runId)
    if runStore.persistActiveOrFinishedRun(snapshot) {
      syncPublishedRunStore()
    } else if isTracked, let error = runStore.lastError {
      metrics.lastError = error
      refreshSnapshot()
      syncPublishedRunStore()
    }
  }

  private func syncPublishedRunStore() {
    lastSavedRun = runStore.savedRun
    previousSavedRun = runStore.previousRun
    hasSessionRun = runStore.hasSessionRun
    storageError = runStore.lastError
  }

  private static func currentBatteryPercent() -> Double? {
    let level = WKInterfaceDevice.current().batteryLevel
    guard level >= 0 else { return nil }
    return Double(level) * 100.0
  }

  private static func hardwareModelIdentifier() -> String {
    var systemInfo = utsname()
    uname(&systemInfo)
    let mirror = Mirror(reflecting: systemInfo.machine)
    let chars = mirror.children.compactMap { child -> Character? in
      guard let value = child.value as? Int8, value != 0 else { return nil }
      return Character(UnicodeScalar(UInt8(value)))
    }
    return chars.isEmpty ? WKInterfaceDevice.current().model : String(chars)
  }

  private static nonisolated func writeDeterministicFile(to url: URL, sizeBytes: Int) throws {
    let chunkSize = 64 * 1_024
    var chunk = Data(count: chunkSize)
    chunk.withUnsafeMutableBytes { raw in
      guard let ptr = raw.bindMemory(to: UInt8.self).baseAddress else { return }
      for i in 0..<chunkSize {
        ptr[i] = UInt8((i * 31 + 17) & 0xFF)
      }
    }
    FileManager.default.createFile(atPath: url.path, contents: nil)
    let handle = try FileHandle(forWritingTo: url)
    var closed = false
    defer {
      if !closed {
        // intentional-suppression: best-effort handle cleanup after a write error before rethrowing.
        try? handle.close()
      }
    }
    var remaining = sizeBytes
    while remaining > 0 {
      if remaining >= chunkSize {
        try handle.write(contentsOf: chunk)
        remaining -= chunkSize
      } else {
        try handle.write(contentsOf: chunk.prefix(remaining))
        remaining = 0
      }
    }
    try handle.close()
    closed = true
  }

  private static func makeBeepWavData() -> Data {
    let sampleRate = 16_000
    let sampleCount = Int(Double(sampleRate) * 0.15)
    let fadeSamples = Int(Double(sampleRate) * 0.01)
    let frequency = 1_200.0
    let dataSize = sampleCount * 2
    var data = Data(capacity: 44 + dataSize)

    func appendUInt32(_ value: UInt32) {
      var le = value.littleEndian
      data.append(Data(bytes: &le, count: 4))
    }
    func appendUInt16(_ value: UInt16) {
      var le = value.littleEndian
      data.append(Data(bytes: &le, count: 2))
    }

    data.append(contentsOf: Array("RIFF".utf8))
    appendUInt32(UInt32(36 + dataSize))
    data.append(contentsOf: Array("WAVE".utf8))
    data.append(contentsOf: Array("fmt ".utf8))
    appendUInt32(16)
    appendUInt16(1)
    appendUInt16(1)
    appendUInt32(UInt32(sampleRate))
    appendUInt32(UInt32(sampleRate * 2))
    appendUInt16(2)
    appendUInt16(16)
    data.append(contentsOf: Array("data".utf8))
    appendUInt32(UInt32(dataSize))

    for i in 0..<sampleCount {
      var env = 1.0
      if i < fadeSamples {
        env = Double(i) / Double(fadeSamples)
      } else if i >= sampleCount - fadeSamples {
        env = Double(sampleCount - i) / Double(fadeSamples)
      }
      let phase = 2.0 * Double.pi * frequency * Double(i) / Double(sampleRate)
      let sample = Int16(max(-1.0, min(1.0, sin(phase) * 0.7 * env)) * Double(Int16.max))
      var le = sample.littleEndian
      data.append(Data(bytes: &le, count: 2))
    }
    return data
  }
}

extension WatchSpikeHarness: HKWorkoutSessionDelegate {
  nonisolated func workoutSession(
    _ workoutSession: HKWorkoutSession,
    didChangeTo toState: HKWorkoutSessionState,
    from fromState: HKWorkoutSessionState,
    date: Date
  ) {
    let label: String
    switch toState {
    case .notStarted: label = "not started"
    case .prepared: label = "prepared"
    case .running: label = "running"
    case .paused: label = "paused"
    case .stopped: label = "stopped"
    case .ended: label = "ended"
    @unknown default: label = "unknown"
    }
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      if self.workoutSession === workoutSession {
        self.metrics.workoutState = label
        self.refreshSnapshot()
      }
    }
  }

  nonisolated func workoutSession(_ workoutSession: HKWorkoutSession, didFailWithError error: Error) {
    let message = error.localizedDescription
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.metrics.workoutState = "error"
      self.metrics.lastError = "HK: \(message)"
      self.refreshSnapshot()
      self.persistCurrentRunIfActive()
    }
  }
}

extension WatchSpikeHarness: CLLocationManagerDelegate {
  nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    let status = manager.authorizationStatus
    DispatchQueue.main.async { [weak self] in
      guard let self, self.isRunning else { return }
      if status == .authorizedWhenInUse || status == .authorizedAlways {
        manager.startUpdatingLocation()
      } else if status == .denied || status == .restricted {
        self.metrics.lastError = "GPS: authorization denied"
        self.refreshSnapshot()
      }
    }
  }

  nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
    let nowMs = WatchSpikeClock.monotonicNowMs()
    DispatchQueue.main.async { [weak self] in
      guard let self, self.isRunning else { return }
      for location in locations {
        guard location.horizontalAccuracy >= 0 else { continue }
        guard location.timestamp.timeIntervalSince(self.gpsStartWallDate) >= -2.0 else { continue }
        self.metrics.recordGpsFix(nowMs: nowMs, accuracyM: location.horizontalAccuracy)
      }
    }
  }

  nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
    if let clError = error as? CLError, clError.code == .locationUnknown { return }
    let message = error.localizedDescription
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.metrics.lastError = "GPS: \(message)"
      self.refreshSnapshot()
    }
  }
}

extension WatchSpikeHarness: AVAudioPlayerDelegate {
  nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      if flag {
        self.metrics.recordBeepSuccess()
      } else {
        self.metrics.recordBeepFailure()
        self.metrics.lastError = "Audio: finish reported false"
      }
      if self.activePlayer === player {
        self.activePlayer = nil
        // intentional-suppression: deactivating audio session between 15s beeps is best-effort.
        try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
      }
    }
  }

  nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
    let message = error?.localizedDescription ?? "decode error"
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.metrics.recordBeepFailure()
      self.metrics.lastError = "Audio decode: \(message)"
      self.refreshSnapshot()
    }
  }
}
#endif
