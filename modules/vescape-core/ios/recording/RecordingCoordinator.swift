import VescapeCore
import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/recording/RecordingCoordinator.kt
internal final class RecordingCoordinator {
  private let store = TelemetryRepository.shared
  private let appData: AppDataRepository
  private var recorder: SessionRecorder?
  private var activeConfig: BoardConnectConfig?
  private var gate = RideRecordingGate()
  private var requestedTelemetryRecordingEnabled = false
  private var privacyZonesReady = false
  #if os(iOS)
  private var backgroundFlush: BackgroundFlushGuard?
  #endif
  var onFailure: (() -> Void)?

  init(appData: AppDataRepository) {
    self.appData = appData
    #if os(iOS)
    backgroundFlush = BackgroundFlushGuard { [weak self] _ in self?.flushPendingTelemetry() }
    #endif
    store.observeRecordingFailure { [weak self] in
      DispatchQueue.main.async {
        self?.gate.storageFailed()
        self?.requestedTelemetryRecordingEnabled = false
        SyncCoordinator.shared.setRidingSamples(false)
        MaintenanceRunner.shared.onRecordingEnded()
        self?.onFailure?()
      }
    }
  }

  private func flushPendingTelemetry() {
    guard gate.isRecording else { return }
    store.flushBlocking()
  }

  var telemetryRecordingEnabled: Bool { gate.isRecording }
  var activeBoardId: String? { gate.isRecording ? gate.boardId : nil }

  func currentRecorder() -> SessionRecorder? { recorder }

  func beginBoardSession(config: BoardConnectConfig, transport: BoardTransport) {
    activeConfig = config
    recorder?.finish(status: "stopped")
    recorder = nil
    if config.recordingEnabled {
      do {
        let recorder = try SessionRecorder(
          deviceName: config.name,
          deviceId: config.bleId,
          pollIntervalMs: config.pollIntervalMs,
          transport: transport
        )
        recorder.start()
        self.recorder = recorder
      } catch {
        UnexpectedNativeError.report(operation: "debug_recording_open", category: "file_open_failed", error: error)
      }
    }
    if config.recordingIntent == .stopped { dropTelemetryRecordingRequest() }
    let startRecording = gate.beginBoardSession(
      boardId: config.appBoardId,
      startRequested: config.linkAttemptId == nil && requestedTelemetryRecordingEnabled,
      recordingIntent: config.recordingIntent
    )
    store.resetSessionState()
    privacyZonesReady = false
    do {
      store.reloadPrivacyZones(try appData.getEnabledPrivacyZones())
      privacyZonesReady = true
    }
    catch { RecordingStorageFailure.reportRead(operation: "recording_privacy_zones_read", error: error) }
    if let settings = readSettings(operation: "recording_settings_read") { store.applySettings(settings) }
    if startRecording { _ = enableTelemetryRecording(config: config) }
  }

  func markBoardReady(config: BoardConnectConfig) {
    activeConfig = config
    guard config.linkAttemptId == nil else { return }
    guard let settings = readSettings(operation: "auto_recording_settings_read") else { return }
    if gate.boardReady(autoRecording: settings["autoRecording"] as? Bool ?? false) {
      _ = enableTelemetryRecording(config: config)
    }
    recordMarker("connected", config: config)
  }

  func updateBoardSessionConfig(_ config: BoardConnectConfig) {
    guard activeConfig?.appBoardId == config.appBoardId else { return }
    activeConfig = config
  }

  private func flushRecordingForStats(_ span: RecordingSpan?) {
    guard let span else { return }
    store.flushBlocking()
    SyncCoordinator.shared.setRidingSamples(false)
    MaintenanceRunner.shared.onRecordingEnded()
    ExternalChunkIngest.requestDrain()
    guard let boardId = span.boardId else { return }
    let throughMs = nowMs()
    Task { await RiderStatsSender.shared.recordingEnded(boardId: boardId, sinceMs: span.startedAtMs, throughMs: throughMs) }
  }

  func finishBoardSession(status: String, markerType: String) {
    finishDebugRecording(status: status)
    if let config = activeConfig { recordMarker(markerType, config: config) }
    flushRecordingForStats(gate.endBoardSession())
    activeConfig = nil
    privacyZonesReady = false
  }

  func dropTelemetryRecordingRequest() {
    requestedTelemetryRecordingEnabled = false
  }

  func setTelemetryRecordingEnabled(_ requested: Bool) -> Bool {
    requestedTelemetryRecordingEnabled = requested
    guard let config = activeConfig else { return false }
    if requested {
      if gate.manualStart(), enableTelemetryRecording(config: config) {
        recordMarker("connected", config: config)
      }
      return gate.isRecording
    }
    recordMarker(recordingStopMarker, config: config, message: "Recording stopped")
    flushRecordingForStats(gate.manualStop())
    return true
  }

  func recordTelemetry(_ capture: TelemetryCapture) {
    guard gate.isRecording else { return }
    store.recordTelemetry(capture)
  }

  func recordGpsFix(_ location: TelemetryLocationCapture) {
    guard gate.isRecording else { return }
    store.recordGpsFix(location, boardId: gate.boardId)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/recording/RecordingCoordinator.kt `recordConnectionLost`
  func recordConnectionLost(config: BoardConnectConfig, lastTelemetryAtMs: Int64?, reason: String) {
    guard let markerAtMs = gate.connectionLostMarkerAt(lastTelemetryAtMs: lastTelemetryAtMs) else { return }
    store.recordMarker(type: "connection_lost", boardId: config.appBoardId, message: reason, occurredAtMs: markerAtMs)
  }

  func recordState(_ status: String, extra: [(String, Any?)] = []) {
    recorder?.recordState(status, extra: extra)
  }

  func recordChunk(direction: String, bytes: [UInt8]) {
    recorder?.recordChunk(direction: direction, bytes: bytes)
  }

  func recordLocation(_ location: TelemetryLocationCapture) {
    recorder?.recordLocation(
      latitude: location.latitude,
      longitude: location.longitude,
      speedMps: location.speedMps,
      bearingDeg: location.bearingDeg,
      accuracyM: location.accuracyM,
      altitudeM: location.altitudeM,
      timestamp: location.timestamp
    )
  }

  private func finishDebugRecording(status: String) {
    recorder?.finish(status: status)
    recorder = nil
  }

  func recordIdlePauseMarker(config: BoardConnectConfig) {
    recordMarker("auto_pause", config: config, message: "Recording paused (idle)")
  }

  func applySettings(_ settings: [String: Any?]) {
    store.applySettings(settings)
  }

  private func enableTelemetryRecording(config: BoardConnectConfig) -> Bool {
    guard config.linkAttemptId == nil, RecordingStorageFailure.value() == nil, privacyZonesReady,
      let settings = readSettings(operation: "recording_settings_read") else { return false }
    store.applySettings(settings)
    gate.started(boardId: config.appBoardId, nowMs: nowMs())
    activeConfig = config
    SyncCoordinator.shared.setRidingSamples(true)
    return true
  }

  private func readSettings(operation: String) -> [String: Any?]? {
    do { return try appData.getSettings() }
    catch {
      RecordingStorageFailure.reportRead(operation: operation, error: error)
      return nil
    }
  }

  private func recordMarker(_ type: String, config: BoardConnectConfig, message: String? = nil) {
    guard gate.isRecording else { return }
    store.recordMarker(type: type, boardId: config.appBoardId, message: message)
  }

  private func nowMs() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000.0) }
}
