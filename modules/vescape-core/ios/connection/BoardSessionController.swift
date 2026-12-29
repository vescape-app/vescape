import VescapeCore
import Foundation
#if os(iOS)
import UIKit
#endif
import UserNotifications

internal struct BoardConnectConfig {
  let appBoardId: String
  let bleId: String
  var name: String
  let transport: BoardTransport?
  let linkVersion: Int?
  let hasBms: Bool?
  let vescFirmwareVersion: String?
  let refloatVersion: String?
  let refloatBaseVersion: String?
  var pollIntervalMs: Int
  var batteryConfig: [String: Any]?
  var liveHistoryLimitMinutes: Int
  var recordingEnabled = false
  var autoReconnect = true
  var linkAttemptId: Int64? = nil
  var replay: ReplaySpec?

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/SessionConfigBuilder.kt `buildSessionConfig`
  static func resolve(
    boardId: String,
    appData: AppDataRepository,
    recordingEnabled: Bool = false,
    hardware: RecordedHardware? = nil
  ) -> BoardConnectConfig? {
    let board: [String: Any?]
    do { guard let stored = try appData.getBoard(boardId) else { return nil }; board = stored }
    catch {
      RecordingStorageFailure.reportRead(operation: "board_connect_read", error: error)
      return nil
    }
    guard board["deletedAt"] as? Int64 == nil else { return nil }
    let link = board["link"] as? [String: Any?]
    let linkedBleId = (link?["bleId"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let name = board["name"] as? String ?? "VESC Board"
    let settings: [String: Any?]
    do { settings = try appData.getSettings() }
    catch {
      RecordingStorageFailure.reportRead(operation: "board_connect_settings_read", error: error)
      return nil
    }
    let hz = AppDataRepository.intValue(settings["telemetryPollRateHz"] ?? nil) ?? 0
    let batteryConfig = AppDataRepository.normalizeBatteryConfig(board["batteryConfig"] ?? nil)
    let liveHistoryLimitMinutes = AppDataRepository.liveHistoryLimitMinutes(settings["liveHistoryLimit"] ?? nil) ?? 5
    if let hardware {
      return BoardConnectConfig(
        appBoardId: boardId,
        bleId: linkedBleId ?? hardware.deviceId ?? boardId,
        name: name,
        transport: hardware.transport,
        linkVersion: LinkIdentity.currentLinkVersion,
        hasBms: hardware.hasBms,
        vescFirmwareVersion: hardware.firmware,
        refloatVersion: hardware.refloatVersion,
        refloatBaseVersion: hardware.refloatVersion.flatMap(LinkIdentity.normalizeRefloatBaseVersion),
        pollIntervalMs: hardware.pollIntervalMs ?? (Int(pollIntervalMsForHz(hz))),
        batteryConfig: batteryConfig,
        liveHistoryLimitMinutes: liveHistoryLimitMinutes,
        recordingEnabled: recordingEnabled
      )
    }
    guard let link, let bleId = linkedBleId else { return nil }
    return BoardConnectConfig(
      appBoardId: boardId,
      bleId: bleId,
      name: name,
      transport: BoardTransport.fromBridge(link["transport"] ?? nil),
      linkVersion: AppDataRepository.intValue(link["linkVersion"] ?? nil),
      hasBms: link["hasBms"] as? Bool,
      vescFirmwareVersion: link["vescFirmwareVersion"] as? String,
      refloatVersion: link["refloatVersion"] as? String,
      refloatBaseVersion: link["refloatBaseVersion"] as? String,
      pollIntervalMs: Int(pollIntervalMsForHz(hz)),
      batteryConfig: batteryConfig,
      liveHistoryLimitMinutes: liveHistoryLimitMinutes,
      recordingEnabled: recordingEnabled
    )
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/service/SessionModels.kt `ReplaySpec`
internal struct ReplaySpec {
  let recording: ReplayRecording
  let warmupMs: Int64
  let loop: Bool
}

/// @platform-diff below.
/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt
/// @platform-diff iOS relies on CoreBluetooth persistent connect for retry timing instead of
/// Android's backoff scheduler (`ReconnectPolicy.nextRetry`). Phases, connect timeouts and the
/// board-ready and stale watchdogs live in `BoardSessionEngine` on both platforms.
@MainActor
internal final class BoardSessionController: @preconcurrency SessionTransportListener, @preconcurrency BleScanListener {
  static let shared = BoardSessionController()
  private static let recordingBlockedPhases: Set<BoardPhase> = [.idle, .connecting, .discovering, .subscribing, .error]

  var emit: ((String, [String: Any?]) -> Void)?
  var onStateChanged: (() -> Void)?

  private let makeGatt: (SessionTransportListener & BleScanListener, Scheduler) -> VescGattClient
  private lazy var gatt = makeGatt(self, scheduler)
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `transport`
  private var simulatedBoard: SimulatedBoard?
  private let suppliedTransport: (SessionTransport & ReconnectScanning)?
  private var virtualBoard: VirtualBoardLink?
  private var virtualWorld: VirtualWorldHandle?
  private var virtualWorldGpsActive: Bool?
  private var appliedGpsSource: SimulatedGpsSource = .os
  private var rawVirtualHeadingDeg: Double?
  private var virtualHeadingValue: Double?
  private var transport: SessionTransport & ReconnectScanning { simulatedBoard ?? virtualBoard ?? suppliedTransport ?? gatt }
  private var devBoardActive: Bool { simulatedBoard != nil || virtualBoard != nil }
  private var activeGpsSource: SimulatedGpsSource {
    resolveSimulatedGpsSource(
      replayActive: simulatedBoard != nil,
      virtualBoardActive: virtualBoard != nil,
      realBoardActive: config != nil && simulatedBoard == nil && virtualBoard == nil,
      worldGpsActive: virtualWorldGpsActive
    )
  }
  private var simulatedGpsOwned: Bool { appliedGpsSource != .os }
  private var virtualWorldWanted: Bool { appVisible || config != nil }
  var replayPlayback: SimulatedBoard? { simulatedBoard }
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `remoteTiltController`
  private lazy var remoteTiltController = RemoteTiltController(
    transport: { [weak self] in
      guard let self, self.phase == .connected else { return nil }
      return self.config?.transport
    },
    send: { [weak self] payload, urgent in
      self?.transport.sendRemoteInput(payload, urgent: urgent) ?? false
    },
    speedKmh: { [weak self] in
      guard let self, !self.isTelemetryStale() else { return nil }
      return self.latestTelemetry?.speed
    },
    scheduler: scheduler
  )
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `boardMoveController`
  private lazy var boardMoveController = BoardMoveController(
    transport: { [weak self] in
      guard let self, self.phase == .connected else { return nil }
      return self.config?.transport
    },
    canMove: { [weak self] in self?.engine.firmwareCommandsTrusted ?? false },
    generation: { [weak self] in BoardMoveGeneration.forBaseVersion(self?.config?.refloatBaseVersion) },
    send: { [weak self] payload, urgent in
      self?.transport.sendRemoteInput(payload, urgent: urgent) ?? false
    },
    scheduler: scheduler
  )

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `remoteInput`
  private lazy var remoteInput = RemoteInputArbiter(
    tilt: remoteTiltController,
    move: boardMoveController,
    nowMs: { Int64(ProcessInfo.processInfo.systemUptime * 1000) },
    sensorBound: { AccessorySessionController.shared.groundClearanceBound() }
  )
  private lazy var groundClearanceBinding = BoardGroundClearanceBinding(
    remoteInput: remoteInput,
    boundInput: { AccessorySessionController.shared.groundClearanceBound() },
    tiltInput: { AccessorySessionController.shared.groundClearanceTilt() }
  )
  private lazy var lightsCoordinator = BoardLightsCoordinator(
    scheduler: scheduler,
    onEchoTimeout: { [weak self] in self?.onLegacyLightsEchoTimeout() },
    onLightsChanged: { [weak self] _ in self?.publishBoardLights() }
  )
  private lazy var powerOffCoordinator = BoardPowerOffCoordinator(scheduler: scheduler)
  private lazy var faultSession = VescFaultSessionCoordinator(
    scheduler: scheduler,
    nowMs: { Self.wallMs() }
  )
  private lazy var warningSession = BoardWarningSessionCoordinator(sink: self)
  private let gpsDiagnostics = GpsSessionDiagnostics()
  private lazy var dropoutGrace = RideDropoutGrace(
    scheduler: scheduler,
    nowMs: { Self.wallMs() },
    onGraceExpired: { [weak self] in self?.sessionWeather.onRideEnded() },
    onDemandChanged: { [weak self] in self?.refreshGpsDemand() }
  )
  private lazy var boardLinkCues = BoardLinkCueController(
    scheduler: scheduler,
    elapsedMs: { [weak self] in self?.elapsedMs() ?? 0 },
    onCue: { [weak self] cue in
      guard let self else { return }
      self.alertAudioPlayer.boardLinkCue(cue, playCue: self.connectionSoundsEnabled)
    }
  )
  private lazy var reconnectCoordinator = ReconnectCoordinator(
    scheduler: scheduler,
    isCurrentSession: { [weak self] in self?.engine.isCurrent($0) ?? false },
    appForeground: { [weak self] in self?.appVisible ?? false },
    setRescanning: { [weak self] in self?.engine.setRescanning($0) },
    connectTransport: { [weak self] in self?.transport.connect(deviceId: $0) },
    disconnectTransport: { [weak self] in self?.transport.disconnect() },
    reconnectTransport: { [weak self] in self?.transport.reconnect() },
    startReconnectScan: { [weak self] in self?.transport.startReconnectScan() },
    stopReconnectScan: { [weak self] in self?.transport.stopReconnectScan() }
  )
  private let configSafetyReadDelaySeconds = 0.4

  var phase: BoardPhase { engine.phase }
  private var publishedPhase: BoardPhase = .idle
  private(set) var connectedBoardId: String?
  private(set) var bleId: String?
  private(set) var boardName: String?
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `currentSessionId`
  var connectionSeq: Int64 { session?.id ?? engine.sessionSequence }
  var lastTelemetryAt: Int64? { engine.lastTelemetryAtMs }
  private(set) var boardError: String?
  var linkIntegrity: LinkIntegrity { engine.linkIntegrity }

  private lazy var engine = BoardSessionEngine(
    scheduler: scheduler,
    listener: self,
    diagnostics: { [weak self] name, properties in self?.recordSessionDiagnostic(name, properties: properties) },
    nowMs: { Self.wallMs() }
  )
  private var session: BoardSession? { engine.session }
  private var config: BoardConnectConfig?
  private let batteryEstimator = BatterySocEstimator()
  private let socWindow = SocMedianWindow()
  private lazy var liveSeries = LiveSeriesEmitter(scheduler: scheduler)
  private let bmsSeriesRing = BmsSeriesRing()
  private var imuSeriesFocused = false
  private var bmsSeriesFocused = false
  private let appData: AppDataRepository
  private let scheduler: Scheduler
  private lazy var recordingCoordinator: RecordingCoordinator = {
    let value = RecordingCoordinator(appData: appData)
    value.onFailure = { [weak self] in self?.onStateChanged?() }
    return value
  }()

  func recordingFailure() -> RecordingStorageFailureKind? { RecordingStorageFailure.value() }
  private let configPersistenceQueue = DispatchQueue(label: "app.vescape.config.persistence", qos: .userInitiated)
  private let boardConfigStore = BoardConfigStore.shared
  private let motorConfigStore = MotorConfigStore.shared
  private lazy var configPort = SessionConfigRWPort(controller: self)
  private lazy var configController = ConfigRWController(scheduler: scheduler, port: configPort)
  private lazy var locationTracker = LocationTracker(
    recentWindowMs: { [weak self] in Int64(max(1, self?.config?.liveHistoryLimitMinutes ?? 5)) * 60_000 },
    recordLocation: { [weak self] in self?.recordingCoordinator.recordLocation($0) },
    navigationFix: { location in
      NavigationController.shared.onFix(
        latitude: location.latitude, longitude: location.longitude, speedMps: location.speedMps
      )
    },
    persistLocation: LastGpsLocationPersistence(appData: appData).onLocationUpdated(_:force:)
  )
  private lazy var gpsMonitor = GpsMonitor(
    onLocation: { [weak self] location in self?.onLocationUpdated(location) },
    onAuthorizationResolved: { [weak self] in self?.onStateChanged?() }
  )
  private lazy var rideTogether = RideTogetherSessionCoordinator(
    appData: appData,
    scheduler: scheduler,
    emit: { [weak self] event, payload in self?.emit?(event, payload) },
    onCue: { [weak self] cue in self?.alertAudioPlayer.playAppCue(cue) },
    latestLocation: { [weak self] in self?.locationTracker.liveLocation },
    presenceInput: { [weak self] in
      guard let self else {
        return PresenceSnapshotInput(
          latestLocation: nil,
          latestPreciseLocation: nil,
          telemetry: nil,
          telemetryFresh: false,
          batterySoc: nil,
          boardName: nil
        )
      }
      let current = self.latestTelemetry
      return PresenceSnapshotInput(
        latestLocation: self.locationTracker.liveLocation,
        latestPreciseLocation: self.locationTracker.livePreciseLocation,
        telemetry: current,
        telemetryFresh: current != nil && !self.isTelemetryStale(),
        batterySoc: self.latestBatterySoc,
        boardName: self.config.map { $0.name.isEmpty ? self.boardName : $0.name } ?? nil
      )
    },
    readPhoneBattery: { [weak self] in self?.readPhoneBattery() },
    onGpsDemandChanged: { [weak self] in self?.refreshGpsDemand() }
  )

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `telemetry`
  private var latestTelemetry: RefloatTelemetry?

  private let suppliedAlertAudioPlayer: AlertAudioPlayer?

  private lazy var alertAudioPlayer: AlertAudioPlayer = {
    if let suppliedAlertAudioPlayer { return suppliedAlertAudioPlayer }
    let player = AlertAudioPlayer()
    player.onDiagnostic = { name, props in DiagnosticsRecorder.shared.record(eventName: name, properties: props) }
    return player
  }()
  private lazy var alertCoordinator = AlertCoordinator(player: alertAudioPlayer)
  private lazy var sessionWeather = SessionWeatherCoordinator(
    isLive: { [weak self] in self?.phase == .connected },
    speakAdvisory: { [weak self] announcement in self?.alertAudioPlayer.speakAdvisory(announcement) }
  )
  private var removeRideNoticesListener: (() -> Void)?
  private var removeLiveActivityNoticesListener: (() -> Void)?
  private var liveActivityNotice: RideNotice?
  private lazy var liveActivity = RideLiveActivityController()
  private lazy var watchMirror = iosWatchMirror(
    scheduler: scheduler,
    snapshot: { [weak self] in self?.watchSnapshot() ?? WatchSnapshot() },
    isStale: { [weak self] in
      guard let self else { return true }
      return latestTelemetry != nil && isTelemetryStale()
    },
    groupFrame: { [weak self] in self?.rideTogetherFrame() },
    command: { [weak self] in self?.acceptWatchCommand($0) },
    record: { [weak self] in self?.recordWatchDiagnostic($0, $1) },
    onNavigatingChanged: { [weak self] in self?.refreshGpsDemand() }
  )
  private var criticalNotificationFaultCode: Int?
  private var liveBatteryPercent: Int?
  private var liveBatteryVoltage: Double?
  private var liveFaultCode: Int?
  private var lastLiveTelemetryRefreshAt: Int64 = 0
  private let liveTelemetryRefreshMinMs: Int64 = 1000
  private var gpsError: String? { gpsMonitor.error }

  private var pendingOnSuccess: (() -> Void)?
  private var pendingOnError: ((String, String) -> Void)?
  private var connectSettled = false

  private(set) var scanPhase = "idle"
  private var hubScan: VirtualHubScan?
  private(set) var scanError: String?

  private let idlePauseDetector = IdlePauseDetector()
  private var connectionSoundsEnabled = false

  private var latestBatterySoc: Double?
  private var latestBatteryVoltage: Double?
  private var lastBatteryPersistedAt: Int64 = 0
  private var lastOdometerPersistedAt: Int64 = 0

  init(
    appData: AppDataRepository = .shared,
    scheduler: Scheduler = MainQueueScheduler(),
    transport: (SessionTransport & ReconnectScanning)? = nil,
    alertAudioPlayer: AlertAudioPlayer? = nil,
    makeGatt: @escaping (SessionTransportListener & BleScanListener, Scheduler) -> VescGattClient = {
      VescGattClient(listener: $0, scanListener: $0, restoreIdentifier: VescGattClient.sessionRestoreIdentifier, scheduler: $1)
    }
  ) {
    self.appData = appData
    self.scheduler = scheduler
    self.suppliedTransport = transport
    self.suppliedAlertAudioPlayer = alertAudioPlayer
    self.makeGatt = makeGatt
    _ = sessionWeather
    liveActivityNotice = RideNotices.shared.current.first
    removeLiveActivityNoticesListener = RideNotices.shared.addListener { [weak self] in
      self?.onRideNoticesChanged($0)
    }
    rideTogether.loadPublicRide()
  }

  deinit {
    removeRideNoticesListener?()
    removeLiveActivityNoticesListener?()
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardDiscovery.kt `start`
  func scan() {
    scanError = nil
    scanPhase = "scanning"
    hubScan?.stop()
    hubScan = VirtualBoards.scan(
      scheduler: scheduler,
      onDevice: { [weak self] device in self?.onVirtualHubDevice(device) },
      onDeviceLost: { [weak self] id in self?.onVirtualHubDeviceLost(id) }
    )
    gatt.startScan()
    onStateChanged?()
  }

  func stopScan() {
    hubScan?.stop()
    hubScan = nil
    gatt.stopScan()
    scanPhase = "idle"
    scanError = nil
    onStateChanged?()
  }

  func connect(
    config: BoardConnectConfig,
    onSuccess: @escaping () -> Void,
    onError: @escaping (String, String) -> Void
  ) {
    if self.config != nil { endSession(phase: .idle, error: nil, replaced: true) }
    simulatedBoard?.disconnect()
    simulatedBoard = nil
    virtualBoard?.close()
    virtualBoard = nil
    releaseGpsFromSession()
    boardLinkCues.reset()
    sessionWeather.onRideEnded()
    let virtualBoardId = config.replay == nil && isVirtualBoardId(config.bleId) ? config.bleId : nil
    let devBoard = config.replay != nil || virtualBoardId != nil
    if devBoard { gatt.disconnect() }
    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `beginSession`
    simulatedBoard = config.replay.map { spec in
      SimulatedBoard(
        recording: spec.recording,
        warmupMs: spec.warmupMs,
        loop: spec.loop,
        listener: self,
        scheduler: scheduler,
        onLocation: { [weak self] fix in
          guard let self else { return }
          self.onLocationUpdated(self.replayedLocation(fix, atMs: Self.wallMs()))
        },
        onEnded: { [weak self] in self?.endSession(phase: .idle, error: nil) }
      )
    }
    virtualBoard = virtualBoardId.flatMap { deviceId in
      VirtualBoards.create(
        deviceId: deviceId,
        listener: self,
        scheduler: scheduler
      )
    }
    if virtualBoard != nil, virtualWorld?.isReachable != true {
      virtualWorldGpsActive = nil
    }
    (transport as? VescGattClient)?.recorder = { [weak self] in self?.recordingCoordinator.currentRecorder() }
    batteryEstimator.ensureLoaded()
    liveSeries.emit = { [weak self] name, body in self?.emit?(name, body) }
    liveSeries.generation = { [weak self] in self?.connectionSeq ?? 0 }
    liveSeries.setWindowMinutes(config.liveHistoryLimitMinutes)
    guard beginSession(config: config, onSuccess: onSuccess, onError: onError) else { return }
    syncVirtualWorld()
    if virtualBoard != nil, virtualWorld?.isReachable != true {
      virtualWorld?.reconnect()
    }
    if virtualBoardId != nil && virtualBoard == nil {
      fail(code: VirtualBoardError.unavailable, message: VirtualBoardError.unavailableMessage)
      return
    }
    engine.connect(deviceId: config.bleId)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `startDebugReplay`
  func startReplay(
    recordingName: String,
    warmupMs: Int64,
    loop: Bool,
    onSuccess: @escaping () -> Void,
    onError: @escaping (String, String) -> Void
  ) {
    guard let boardId = selectedDevBoardId(runs: "Replay", onError: onError) else { return }
    guard
      let url = ReplayRecordings.url(name: recordingName),
      // intentional-suppression: an unreadable recording is reported as not found
      let jsonl = try? String(contentsOf: url, encoding: .utf8)
    else {
      onError("REPLAY_NOT_FOUND", "Debug recording not found: \(recordingName)")
      return
    }
    let recording = ReplayRecording.parse(name: recordingName, jsonl: jsonl)
    guard var config = BoardConnectConfig.resolve(boardId: boardId, appData: appData, hardware: recording.hardware) else {
      onError("ERR_NO_BOARD", "Board not found: \(boardId)")
      return
    }
    config.replay = ReplaySpec(recording: recording, warmupMs: min(max(0, warmupMs), recording.durationMs), loop: loop)
    connect(config: config, onSuccess: onSuccess, onError: onError)
  }

  private func selectedDevBoardId(runs: String, onError: (String, String) -> Void) -> String? {
    do {
      guard let selected = try appData.getSettings()["selectedBoardId"] as? String else {
        onError("ERR_NO_BOARD", "\(runs) runs as the selected Board: select one first")
        return nil
      }
      return selected
    } catch {
      RecordingStorageFailure.reportRead(operation: "replay_settings_read", error: error)
      onError("APP_STORAGE_READ_FAILED", "Could not read replay settings")
      return nil
    }
  }

  var onFreshConfigPersisted: ((String, BoardLinkConfigKind, Int64) -> Void)?
  var onLinkSessionEnded: ((Int64, String, String) -> Void)?
  var onLinkConfigUnavailable: ((String, BoardLinkConfigKind, Int64, String, String) -> Void)?

  @discardableResult
  func stopBoard() -> Bool {
    guard session != nil || pendingResume != nil || SessionResumeStore.shared.pending != nil else { return false }
    endSession(phase: .idle, error: nil)
    return true
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `isPowerOffSupported`
  var powerOffSupported: Bool {
    phase == .connected && supportsBoardPowerOff(vescLiveFirmware ?? config?.vescFirmwareVersion)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `powerOffBoard`
  func powerOffBoard(onComplete: @escaping (BoardPowerOffOutcome) -> Void) {
    let rideState = latestTelemetry.map {
      BoardRideState(state: $0.state, switchState: $0.switchState, receivedAtMs: $0.lastPacketAt)
    }
    powerOffCoordinator.requestPowerOff(
      phase: phase,
      firmwareVersion: vescLiveFirmware ?? config?.vescFirmwareVersion,
      commandsTrusted: engine.firmwareCommandsTrusted,
      transport: config?.transport,
      configWriteInFlight: configController.isWriteInFlight,
      rideState: rideState,
      erpm: latestTelemetry?.erpm,
      nowMs: nowMs(),
      send: { [weak self] payload in
        self?.engine.sendPayload(payload, tag: "power_off") ?? false
      },
      onComplete: { [weak self] outcome in
        if outcome == .didNotPowerOff {
          self?.recordConnectionDiagnostic(
            "board_power_off_timeout",
            operation: "power_off",
            message: "Board did not power off"
          )
        }
        onComplete(outcome)
      }
    )
  }

  fileprivate var manualStopBoardId: String? {
    config?.appBoardId ?? pendingResume?.appBoardId ?? SessionResumeStore.shared.pending?.appBoardId
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/config/ConfigRWController.kt `consumeRead`
  func refreshBoardConfigValues(
    onSuccess: @escaping ([String: Any?]) -> Void,
    onError: @escaping (String, String) -> Void
  ) {
    configController.consumeRead(
      onSuccess: onSuccess,
      onError: onError
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/service/BoardSessionHost.kt `applyBoardConfigChangeset`
  func applyBoardConfigChangeset(
    boardId: String,
    changes: [String: Any],
    source: BoardConfigRevisionSource = .app,
    expectedSchemaHash: String? = nil,
    onSuccess: @escaping ([String: Any?]) -> Void,
    onError: @escaping (String, String) -> Void
  ) {
    configController.consumeChangeset(
      boardId: boardId,
      changes: changes,
      source: source,
      expectedSchemaHash: expectedSchemaHash,
      onSuccess: onSuccess,
      onError: onError
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/config/ConfigRWController.kt `consumeWrite`
  func pushProfileToBoard(
    profileId: String,
    onSuccess: @escaping ([String: Any?]) -> Void,
    onError: @escaping (String, String) -> Void
  ) {
    configController.consumeWrite(
      profileId: profileId,
      onSuccess: onSuccess,
      onError: onError
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/LiveStateMapper.kt `remoteTiltWire`
  func remoteTiltState() -> [String: Any?]? {
    let phase = remoteTiltController.phase
    if phase == .idle { return nil }
    var wire: [String: Any?] = [
      "value": remoteTiltController.currentValue,
      "phase": phase.wireValue,
      "owner": remoteInput.owner.wire,
    ]
    if let decay = remoteTiltController.decayProgress {
      wire["decay"] = [
        "delayMs": decay.delayMs, "elapsedMs": decay.elapsedMs, "totalMs": decay.totalMs,
      ]
    }
    if let distance = remoteTiltController.distanceProgress {
      wire["distanceDecay"] = [
        "delayMs": distance.delayMs, "travelledM": distance.travelledM, "totalM": distance.totalM,
      ] as [String: Any]
    }
    return wire
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `startGroundClearanceTilt`
  private func startGroundClearanceTilt(session: BoardSession) {
    let scheduler = scheduler
    groundClearanceBinding.start(
      schedule: { [weak self] tick in
        scheduler.postDelayedForSession(
          session, delayMs: BoardGroundClearanceBinding.tickMs,
          isCurrent: { [weak self] in self?.engine.isCurrent($0) ?? false }
        ) { _ in tick() }
      },
      boardInput: { [weak self] in
        guard let self else {
          return BoardGroundClearanceBinding.BoardInput(commandsTrusted: false, telemetryFresh: false)
        }
        return BoardGroundClearanceBinding.BoardInput(
          commandsTrusted: self.engine.firmwareCommandsTrusted,
          telemetryFresh: self.latestTelemetry != nil && !self.isTelemetryStale()
        )
      }
    )
  }

  private func stopGroundClearanceTilt() {
    groundClearanceBinding.stop()
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `groundClearanceTiltState`
  /// @parity /modules/vescape-core/src/index.ts `GroundClearanceTiltState`
  func groundClearanceTiltState() -> [String: Any?] {
    groundClearanceBinding.state()
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `lightsEventBody`
  func lightsEventBody() -> [String: Any?] {
    ["enabled": lightsCoordinator.state?.enabled, "headlightsEnabled": lightsCoordinator.state?.headlightsEnabled]
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `publishBoardLights`
  private func publishBoardLights() {
    emit?("onBoardLights", lightsEventBody())
    pushWatchBoard()
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `pushWatchBoard`
  private func pushWatchBoard() {
    watchMirror.pushBoard(
      WatchBoardLights(
        lightsEnabled: lightsCoordinator.state?.enabled,
        headlightsEnabled: lightsCoordinator.state?.headlightsEnabled,
        lightsControllable: engine.firmwareCommandsTrusted && config != nil
      )
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `watchLightsRelay`
  private lazy var watchLightsRelay = WatchLightsRelay(
    currentLights: { [weak self] in self?.lightsCoordinator.state },
    setLights: { [weak self] enabled, headlights in
      self?.setBoardLights(enabled: enabled, headlightsEnabled: headlights) ?? false
    },
    record: { [weak self] name, props in self?.recordWatchDiagnostic(name, props) }
  )

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `boardMoveStrengthPercent`
  private var boardMoveStrengthPercent =
    AppDataRepository.boardMoveStrengthPercent(AppDataRepository.defaultSettings["boardMoveStrengthPercent"]) ?? 0

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `watchMoveRelay`
  private lazy var watchMoveRelay = WatchMoveRelay(
    scheduler: scheduler,
    strengthPercent: { [weak self] in self?.boardMoveStrengthPercent ?? 0 },
    startMove: { [weak self] input in self?.startBoardMove(input: input) ?? false },
    stopMove: { [weak self] in self?.stopBoardMove() ?? false },
    record: { [weak self] name, props in self?.recordWatchDiagnostic(name, props) }
  )

  private var watchTiltRefused = false

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `watchTiltLock`
  private func watchTiltLock(_ value: Int) {
    let refused = !lockRemoteTilt(value: value)
    guard refused != watchTiltRefused else { return }
    watchTiltRefused = refused
    recordWatchDiagnostic(refused ? "watch_tilt_refused" : "watch_tilt_locked", ["value": value])
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `watchTiltCancel`
  private func watchTiltCancel() {
    watchTiltRefused = false
    recordWatchDiagnostic("watch_tilt_cancel", ["accepted": stopRemoteTilt()])
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `onBoardLightsEcho`
  private func onBoardLightsEcho(_ lights: BoardLightsState) {
    let shouldRebase = lightsCoordinator.onLightsEcho(
      lights,
      refloatBaseVersion: config?.refloatBaseVersion,
      configWriteInFlight: configController.isWriteInFlight
    )
    guard shouldRebase, let values = boardConfigValues else { return }
    let patched: BoardConfigValues?
    do {
      patched = try values.withLights(enabled: lights.enabled, headlightsEnabled: lights.headlightsEnabled)
    } catch {
      let encodeError = error as? RefloatConfigEncodeException
      recordConnectionDiagnostic(
        "board_lights_write_base_patch_failed",
        operation: "config_rw",
        message: encodeError?.message ?? String(describing: error),
        extra: ["code": encodeError?.code.rawValue]
      )
      // intentional-suppression: provisional values carry no write base, so the encoder is never reached
      patched = try? values.demotedToProvisional().withLights(
        enabled: lights.enabled, headlightsEnabled: lights.headlightsEnabled
      )
    }
    guard let rebased = patched else { return }
    boardConfigValues = rebased
    guard let boardId = rebased.boardId, let baseVersion = rebased.refloatBaseVersion else { return }
    let patch = rebased.values.filter {
      $0.key == BoardConfigFlagField.ledsOn.id || $0.key == BoardConfigFlagField.headlightsOn.id
    }
    let store = boardConfigStore
    configPersistenceQueue.async {
      do { try store.patch(boardId: boardId, refloatBaseVersion: baseVersion, values: patch) }
      catch { RecordingStorageFailure.report(operation: "board_config_patch", category: "write_failed", error: error) }
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `syncBoardLightsFromConfig`
  private func syncBoardLightsFromConfig(_ values: BoardConfigValues) {
    lightsCoordinator.syncFromConfig(
      refloatBaseVersion: config?.refloatBaseVersion,
      ledsOn: values.flag(.ledsOn),
      headlightsOn: values.flag(.headlightsOn)
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `setBoardLights`
  func setBoardLights(enabled: Bool, headlightsEnabled: Bool) -> Bool {
    guard let config else { return false }
    return lightsCoordinator.setLights(
      enabled: enabled,
      headlightsEnabled: headlightsEnabled,
      commandsTrusted: engine.firmwareCommandsTrusted,
      transport: config.transport,
      refloatBaseVersion: config.refloatBaseVersion,
      configWriteInFlight: configController.isWriteInFlight,
      send: { [weak self] payload in
        guard let self else { return false }
        return self.sendPayloadWithRetry(payload, session: self.session)
      }
    )
  }

  private func onLegacyLightsEchoTimeout() {
    boardConfigValues = boardConfigValues?.demotedToProvisional()
    recordConnectionDiagnostic(
      "board_lights_echo_timeout",
      operation: "config_rw",
      message: "Lights echo timed out"
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `setRemoteTilt`
  func setRemoteTilt(value: Int) -> Bool {
    engine.firmwareCommandsTrusted && remoteInput.manualHold(value)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `lockRemoteTilt`
  func lockRemoteTilt(value: Int) -> Bool {
    engine.firmwareCommandsTrusted && remoteInput.manualLock(value)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `releaseRemoteTilt`
  func releaseRemoteTilt(value: Int, durationMs: Int64) -> Bool {
    engine.firmwareCommandsTrusted && remoteInput.manualRelease(value, durationMs: durationMs)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `releaseRemoteTiltOverDistance`
  func releaseRemoteTiltOverDistance(value: Int, distanceM: Double) -> Bool {
    engine.firmwareCommandsTrusted && remoteInput.manualReleaseOverDistance(value, distanceM: distanceM)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `stopRemoteTilt`
  func stopRemoteTilt() -> Bool {
    remoteInput.cancelTilt()
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `startBoardMove`
  func startBoardMove(input: Int) -> Bool {
    remoteInput.startMove(input)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `stopBoardMove`
  func stopBoardMove() -> Bool {
    remoteInput.stopMove()
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `gpsPhase`
  func gpsPhase() -> String { (simulatedGpsOwned ? GpsPhase.active : gpsMonitor.phase).rawValue }

  func gpsTrailGeneration() -> Int64 { locationTracker.trailGeneration }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `currentVirtualHeadingDeg`
  func virtualHeadingDeg() -> Double? { virtualHeadingValue }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `refreshVirtualWorld`
  func refreshVirtualWorld() {
    if let virtualWorld, virtualWorldWanted {
      virtualWorld.reconnect()
    } else {
      syncVirtualWorld()
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `syncVirtualWorld`
  /// @platform-diff iOS keeps the world client in the app singleton; Android hosts it inside
  /// `CoreForegroundService`, where idle world sensors require location permission or an active session.
  private func syncVirtualWorld() {
    if virtualWorldWanted {
      if virtualWorld == nil {
        virtualWorld = VirtualBoards.world(
          scheduler: scheduler,
          onState: { [weak self] state in self?.onVirtualWorldState(state) },
          onLocation: { [weak self] fix in self?.onVirtualWorldLocation(fix) },
          onHeading: { [weak self] heading in self?.updateVirtualHeading(heading) }
        )
      }
      return
    }
    virtualWorld?.stop(notify: false)
    virtualWorld = nil
    onVirtualWorldState(VirtualWorldState(gpsActive: false, headingDeg: nil))
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `onVirtualWorldState`
  private func onVirtualWorldState(_ state: VirtualWorldState) {
    virtualWorldGpsActive = state.gpsActive
    rawVirtualHeadingDeg = state.headingDeg.flatMap { $0.isFinite ? $0 : nil }
    syncVirtualHeading()
    if syncGpsSource() {
      refreshGpsDemand()
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `onVirtualWorldLocation`
  private func onVirtualWorldLocation(_ fix: ReplayLocation) {
    guard appliedGpsSource == .world, virtualWorldGpsActive == true else { return }
    onLocationUpdated(replayedLocation(fix, atMs: Self.wallMs()))
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `updateVirtualHeading`
  /// @parity /modules/vescape-core/src/index.ts `VirtualHeadingEvent`
  private func updateVirtualHeading(_ headingDeg: Double?) {
    rawVirtualHeadingDeg = headingDeg.flatMap { $0.isFinite ? $0 : nil }
    syncVirtualHeading()
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `syncVirtualHeading`
  private func syncVirtualHeading() {
    let next = resolveVirtualHeading(
      rawHeadingDeg: rawVirtualHeadingDeg,
      replayActive: simulatedBoard != nil,
      realBoardActive: config != nil && simulatedBoard == nil && virtualBoard == nil
    )
    guard virtualHeadingValue != next else { return }
    virtualHeadingValue = next
    emit?("onVirtualHeading", ["headingDeg": next as Any?])
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `syncGpsSource`
  private func syncGpsSource() -> Bool {
    let next = activeGpsSource
    guard next != appliedGpsSource else { return false }
    let previous = appliedGpsSource
    appliedGpsSource = next
    if previous != .os { locationTracker.endSimulatedSource() }
    if next != .os { locationTracker.beginSimulatedSource() }
    return true
  }
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `gpsMode`
  func gpsMode() -> String { gpsMonitor.mode.rawValue }
  func gpsLatestLocation() -> [String: Any?]? { locationTracker.latestLocation?.map }
  func gpsLatestPreciseLocation() -> [String: Any?]? { locationTracker.latestPreciseLocation?.map }
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LocationTracker.kt `riderPosition`
  func riderPosition() -> (latitude: Double, longitude: Double)? {
    guard let location = locationTracker.riderPosition else { return nil }
    return (location.latitude, location.longitude)
  }
  func gpsRecentLocations() -> [[String: Any?]] { locationTracker.recentLocations }
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/TelemetryPipeline.kt `recentSnapshot`
  func recentTelemetry() -> [[String: Any?]] { liveSeries.recentSnapshot() }
  func gpsLastError() -> String? { gpsError }
  func telemetryRecordingEnabled() -> Bool { recordingCoordinator.telemetryRecordingEnabled }
  func recordingPaused() -> Bool { idlePauseDetector.isPaused }
  func recordingActiveBoardId() -> String? { recordingCoordinator.activeBoardId }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `appVisible`
  var appVisible: Bool = false {
    didSet {
      guard appVisible != oldValue else { return }
      engine.setPollIntervalMs(effectivePollIntervalMs())
      syncVirtualWorld()
      refreshGpsDemand()
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `riding`
  private var riding: Bool {
    guard config != nil, !idlePauseDetector.isPaused else { return false }
    return dropoutGrace.isRidingThroughDropout()
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `refreshGpsDemand`
  func refreshGpsDemand() {
    let mode = GpsDemand.resolve(
      appVisible: appVisible,
      riding: riding,
      watchNavigating: watchMirror.navigating,
      replayOwnsPosition: simulatedGpsOwned,
      manualPublicRide: rideTogether.publicRideNeedsGps
    )
    let wasActive = gpsMonitor.active
    gpsMonitor.apply(mode)
    if config != nil, dropoutGrace.linkLostAtMs != nil, !riding { alertAudioPlayer.goIdle() }
    if wasActive, mode == .off {
      if !simulatedGpsOwned { locationTracker.flushLastGpsLocation() }
      DispatchQueue.global(qos: .utility).async { TelemetryRepository.shared.flushBlocking() }
    }
    onStateChanged?()
  }

  func stopLocationUpdates() {
    gpsMonitor.stop()
    onStateChanged?()
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `setTelemetryRecordingEnabled`
  func setTelemetryRecordingEnabled(_ enabled: Bool) -> Bool {
    if enabled, config == nil || Self.recordingBlockedPhases.contains(phase) {
      recordingCoordinator.dropTelemetryRecordingRequest()
      emit?("onError", ["message": "Recording requires a connected board"])
      onStateChanged?()
      return false
    }
    if !enabled { resetIdlePause() }
    let ok = recordingCoordinator.setTelemetryRecordingEnabled(enabled)
    syncResumeMarkerRecording()
    refreshGpsDemand()
    onStateChanged?()
    return ok
  }

  private func applyAppSoundSettings(_ settings: [String: Any?]) {
    connectionSoundsEnabled = settings["connectionSoundsEnabled"] as? Bool ?? true
    alertAudioPlayer.applySoundSettings(settings)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `consumePendingRideTogetherObserve`
  func startRideTogetherObserve(_ url: String) {
    do { applyAppSoundSettings(try appData.getSettings()) }
    catch { RecordingStorageFailure.reportRead(operation: "ride_together_sound_settings", error: error) }
    rideTogether.startObserve(url)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `stopRideTogetherObserve`
  func stopRideTogetherObserve() { rideTogether.stopObserve() }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `resyncRideTogether`
  func resyncRideTogether() { rideTogether.resync() }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `replayRideTogetherEvent`
  func replayRideTogetherEvent(_ name: String) { rideTogether.replayEvent(name) }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `setPublicRide`
  func setPublicRide(on: Bool, until: Int64?) { rideTogether.setPublicRide(on: on, until: until) }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `setPublicRideVisibility`
  func setPublicRideVisibility(_ visibility: String) { rideTogether.setPublicRideVisibility(visibility) }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `setManualPublicRideSharing`
  func setManualPublicRideSharing(_ enabled: Bool) { rideTogether.setManualPublicRideSharing(enabled) }

  func watchPublicRiders() { rideTogether.watchPublicRiders() }

  func stopWatchingPublicRiders() { rideTogether.stopWatchingPublicRiders() }

  func sendRideTogetherSignal(_ kind: String) { rideTogether.sendSignal(kind) }

  func clearRideTogetherSignal() { rideTogether.clearSignal() }

  func sendRideTogetherHazard(_ kind: String) { rideTogether.sendHazard(kind) }

  func clearRideTogetherHazard() { rideTogether.clearHazard() }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `readPhoneBattery`
  func readPhoneBattery() -> Double? {
    #if os(iOS)
    UIDevice.current.isBatteryMonitoringEnabled = true
    let level = UIDevice.current.batteryLevel
    return level < 0 ? nil : Double(level)
    #else
    return nil
    #endif
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/service/BoardSessionHost.kt `reloadPrivacyZonesIntoRecorder`
  nonisolated static func reloadPrivacyZonesIntoRecorder() throws {
    TelemetryRepository.shared.reloadPrivacyZones(try AppDataRepository.shared.getEnabledPrivacyZoneEntities())
    Task { @MainActor in shared.loadPrivacyZones() }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `loadPrivacyZones`
  func loadPrivacyZones() { rideTogether.loadPrivacyZones() }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `loadRideTogetherTarget`
  func loadRideTogetherTarget() { rideTogether.loadTarget() }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `isTelemetryStale`
  private func isTelemetryStale(now: Int64 = BoardSessionController.wallMs()) -> Bool {
    engine.isTelemetryStale(nowMs: now)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `loadAlertRules`
  func reloadAlertRules() {
    guard let boardId = config?.appBoardId else {
      alertCoordinator.replaceRules([])
      return
    }
    let board: [String: Any?]?
    let settings: [String: Any?]
    do { board = try appData.getBoard(boardId); settings = try appData.getSettings() }
    catch {
      RecordingStorageFailure.reportRead(operation: "alert_settings_read", error: error)
      return
    }
    let enabled = ((board?["legalMode"] ?? nil) as? [String: Any])?["enabled"] as? Bool ?? false
    let jurisdictionCode =
      ((settings["legalPolicy"] ?? nil) as? [String: Any])?["jurisdictionCode"] as? String
    let speeds = jurisdictionCode.flatMap(LegalPolicyCoordinator.shared.current.speeds)
    let alertRules: [AlertRule]
    do { alertRules = try appData.getEnabledAlertRules(boardId) }
    catch {
      RecordingStorageFailure.reportRead(operation: "enabled_alert_rules_read", error: error)
      return
    }
    alertCoordinator.replaceRules(withLegalModeOverlay(
      alertRules,
      boardId: boardId,
      enabled: enabled,
      warningSpeedKmh: speeds?.warningSpeedKmh,
      limitSpeedKmh: speeds?.limitSpeedKmh
    ))
  }

  func legalModeEnableError(boardId: String) -> (String, String)? {
    VescapeCore.legalModeEnableError(
      phase: phase,
      activeBoardId: connectedBoardId,
      linkIntegrity: linkIntegrity,
      requestedBoardId: boardId
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `reloadBoardDataForActiveBoard`
  func reloadBoardDataForActiveBoard() {
    guard let current = config else { return }
    let board: [String: Any?]
    do { guard let stored = try appData.getBoard(current.appBoardId) else { return }; board = stored }
    catch {
      RecordingStorageFailure.reportRead(operation: "active_board_read", error: error)
      return
    }
    let name = (board["name"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? current.name
    var updated = current
    updated.name = name
    updated.batteryConfig = AppDataRepository.normalizeBatteryConfig(board["batteryConfig"] ?? nil)
    config = updated
    recordingCoordinator.updateBoardSessionConfig(updated)
    boardName = name
    refreshLiveActivity()
    onStateChanged?()
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `loadTelemetrySettings`
  func reloadTelemetrySettings() {
    let settings: [String: Any?]
    do { settings = try appData.getSettings() }
    catch {
      RecordingStorageFailure.reportRead(operation: "telemetry_settings_read", error: error)
      return
    }
    applyAppSoundSettings(settings)
    let hz = AppDataRepository.intValue(settings["telemetryPollRateHz"] ?? nil) ?? 0
    let liveHistoryLimit = AppDataRepository.liveHistoryLimitMinutes(settings["liveHistoryLimit"] ?? nil)
      ?? config?.liveHistoryLimitMinutes
      ?? 5
    if var updated = config {
      updated.pollIntervalMs = Int(pollIntervalMsForHz(hz))
      updated.liveHistoryLimitMinutes = liveHistoryLimit
      config = updated
    }
    let collectionWasEnabled = VescFaultCoordinator.shared.collectionEnabled
    let collectionEnabled = settings["vescFaultCollectionEnabled"] as? Bool ?? true
    VescFaultCoordinator.shared.collectionEnabled = collectionEnabled
    VescFaultCaptureCoordinator.shared.setCollectionEnabled(collectionEnabled)
    if !collectionWasEnabled, collectionEnabled {
      faultSession.resetObservation()
    }
    sessionWeather.updateSettings(WeatherAlertSettings(settings: settings))
    alertCoordinator.distanceUnit = settings["distanceUnit"] as? String ?? "km"
    alertCoordinator.temperatureUnit = settings["temperatureUnit"] as? String ?? "celsius"
    let warningAction = warningSession.setEnabled(
      settings["boardWarningsEnabled"] as? Bool ?? true,
      linkTrusted: engine.linkIntegrity == .trusted,
      hasFreshBoardConfig: boardConfigValues?.freshness == .fresh
    )
    switch warningAction {
    case .evaluateFreshConfig:
      if let values = boardConfigValues { evaluateConfigSafety(values) }
    case .scheduleConfigRead:
      boardConfigReadScheduled = false
      scheduleBoardConfigRead()
    case .none:
      break
    }
    if config != nil { engine.setPollIntervalMs(effectivePollIntervalMs()) }
    liveSeries.setWindowMinutes(liveHistoryLimit)
    socWindow.windowMs = Int64(AppDataRepository.intValue(settings["socEstimateWindowSeconds"] ?? nil) ?? 20) * 1000
    recordingCoordinator.applySettings(settings)
    locationTracker.pruneRecentLocations(now: nowMs())
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `previewAlertSound`
  func previewAlertSound(_ spec: String) {
    do {
      let settings = try appData.getSettings()
      alertAudioPlayer.applySoundSettings(settings)
      alertAudioPlayer.preview(
        spec: spec,
        distanceUnit: settings["distanceUnit"] as? String ?? "km",
        temperatureUnit: settings["temperatureUnit"] as? String ?? "celsius"
      )
    } catch { RecordingStorageFailure.reportRead(operation: "alert_preview_settings", error: error) }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `previewWeatherAlert`
  func previewWeatherAlert(_ line: WeatherAlertLine) {
    do { alertAudioPlayer.applySoundSettings(try appData.getSettings()) }
    catch { RecordingStorageFailure.reportRead(operation: "alert_preview_settings", error: error) }
    alertAudioPlayer.speakVoice(line.voiceAnnouncement, ignoreSpeedScale: true)
  }

  func playPackSound(pack: String, slot: String) {
    alertAudioPlayer.playPackSound(pack: pack, slot: slot)
  }

  private var pendingResume: SessionResumeMarker?
  private var pendingResumeExpiry: Cancellable?
  private let pendingResumeWindowSeconds = 15.0

  func prepareForLaunch() {
    guard session == nil, pendingResume == nil else { return }
    guard let marker = SessionResumeStore.shared.pending else { return }
    pendingResume = marker
    pendingResumeExpiry = scheduler.postDelayed(Int64(pendingResumeWindowSeconds * 1000)) {
      [weak self] in self?.expirePendingResume()
    }
    _ = gatt
  }

  private func expirePendingResume() {
    pendingResumeExpiry = nil
    guard pendingResume != nil, session == nil else {
      pendingResume = nil
      return
    }
    pendingResume = nil
    reapOrphanLiveActivities()
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/service/AutoConnectProvider.kt
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `autoConnectSelectedBoard`
  func autoConnectSelectedBoard() {
    guard !BoardProbeAutoStartGate.active else {
      NSLog("[VescAutoConnect] skipped: Board Probe active")
      return
    }
    let settings: [String: Any?]
    do { settings = try appData.getSettings() }
    catch {
      RecordingStorageFailure.reportRead(operation: "auto_connect_settings_read", error: error)
      return
    }
    let decision = AutoConnectGate.decide(
      settings: settings,
      suppressedBoardId: ManualBoardStop.suppressedBoardId(),
      hasLiveSession: session != nil,
      resumePending: pendingResume != nil
    )
    NSLog(
      "[VescAutoConnect] launch decision=%@ settingsKeys=%d autoConnect=%@ selectedBoardId=%@ tombstone=%@",
      String(describing: decision),
      settings.count,
      String(describing: settings["autoConnect"] as? Bool),
      String(describing: settings["selectedBoardId"] as? String),
      String(describing: ManualBoardStop.suppressedBoardId())
    )
    guard case let .connect(boardId) = decision else { return }
    DispatchQueue.main.async {
      guard self.session == nil, self.pendingResume == nil else {
        NSLog("[VescAutoConnect] aborted on main queue: session adopted between launch and connect")
        return
      }
      guard !ManualBoardStop.isAutoStartSuppressed(boardId: boardId), !BoardProbeAutoStartGate.active else { return }
      guard let config = BoardConnectConfig.resolve(boardId: boardId, appData: self.appData) else {
        NSLog("[VescAutoConnect] no connect config for board %@ (unlinked?)", boardId)
        return
      }
      NSLog("[VescAutoConnect] connecting board=%@ bleId=%@", boardId, config.bleId)
      self.connect(config: config, onSuccess: {}, onError: { code, message in
        NSLog("[VescAutoConnect] connect failed %@: %@", code, message)
      })
    }
  }

  private func clearPendingResume() {
    pendingResumeExpiry?.cancel()
    pendingResumeExpiry = nil
    pendingResume = nil
  }

  private func resumeSession(marker: SessionResumeMarker, restoredPeripheralIds: [String]) {
    guard session == nil else { return }
    guard let config = BoardConnectConfig.resolve(boardId: marker.appBoardId, appData: appData) else {
      SessionResumeStore.shared.clear()
      clearPendingResume()
      reapOrphanLiveActivities()
      return
    }
    gatt.recorder = { [weak self] in self?.recordingCoordinator.currentRecorder() }
    batteryEstimator.ensureLoaded()
    liveSeries.emit = { [weak self] name, body in self?.emit?(name, body) }
    liveSeries.generation = { [weak self] in self?.connectionSeq ?? 0 }
    liveSeries.setWindowMinutes(config.liveHistoryLimitMinutes)
    if marker.recordingActive {
      _ = recordingCoordinator.setTelemetryRecordingEnabled(true)
    }
    guard beginSession(
      config: config,
      resume: true,
      onSuccess: {},
      onError: { _, _ in }
    ) else {
      SessionResumeStore.shared.clear()
      clearPendingResume()
      return
    }
    let restoredId = restoredPeripheralIds.first {
      $0.caseInsensitiveCompare(config.bleId) == .orderedSame
    }
    engine.adopt()
    if let restoredId, gatt.adoptRestored(peripheralId: restoredId) {
      recordConnectionDiagnostic(
        "session_restored",
        operation: "connect",
        message: "Board Session resumed from CoreBluetooth state restoration",
        extra: ["recording_active": marker.recordingActive]
      )
    } else {
      recordConnectionDiagnostic(
        "session_restored",
        operation: "connect",
        message: "Board Session resumed without a restored peripheral",
        extra: ["recording_active": marker.recordingActive]
      )
      engine.connect(deviceId: config.bleId)
    }
    clearPendingResume()
  }

  private func syncResumeMarkerRecording() {
    guard session != nil, !devBoardActive else { return }
    SessionResumeStore.shared.setRecording(
      active: recordingCoordinator.telemetryRecordingEnabled
    )
  }

  @discardableResult
  private func beginSession(
    config: BoardConnectConfig,
    resume: Bool = false,
    onSuccess: @escaping () -> Void,
    onError: @escaping (String, String) -> Void
  ) -> Bool {
    guard let sessionTransport = config.transport else {
      failNeedsLink(config, onError: onError)
      return false
    }
    reconnectCoordinator.resetSession()
    faultSession.cancelRead()
    stopPolling()
    lightsCoordinator.resetGate()
    configController.onSessionTerminated("Board session replaced")
    engine.beginSession(spec: config.sessionSpec(transport: sessionTransport), transport: transport)
    socWindow.reset()
    bmsSeriesRing.clear()
    warningSession.beginSession()
    boardConfigReadScheduled = false
    motorConfigRequested = false
    boardConfigValues = nil
    motorConfigValues = nil
    vescLiveFirmware = nil
    self.config = config
    _ = syncGpsSource()
    syncVirtualHeading()
    alertCoordinator.updateBoardConfigValues([:])
    restoreBoardConfigValues(config)
    restoreMotorConfigValues(config)
    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `connectSelectedBoard`
    if !devBoardActive {
      ManualBoardStop.clearAutoStartSuppression()
    }
    let sessionSettings: [String: Any?]
    do { sessionSettings = try appData.getSettings() }
    catch {
      RecordingStorageFailure.reportRead(operation: "session_settings_read", error: error)
      sessionSettings = [:]
    }
    VescFaultCoordinator.shared.collectionEnabled = sessionSettings["vescFaultCollectionEnabled"] as? Bool ?? true
    wireFaultCaptures()
    _ = warningSession.setEnabled(
      sessionSettings["boardWarningsEnabled"] as? Bool ?? true,
      linkTrusted: false,
      hasFreshBoardConfig: false
    )
    sessionWeather.updateSettings(WeatherAlertSettings(settings: sessionSettings))
    connectionSoundsEnabled = sessionSettings["connectionSoundsEnabled"] as? Bool ?? true
    alertCoordinator.distanceUnit = sessionSettings["distanceUnit"] as? String ?? "km"
    alertCoordinator.temperatureUnit = sessionSettings["temperatureUnit"] as? String ?? "celsius"
    alertAudioPlayer.applySoundSettings(sessionSettings)
    alertAudioPlayer.wake()
    recordingCoordinator.beginBoardSession(config: config, transport: sessionTransport)
    gpsDiagnostics.begin(atMs: nowMs())
    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt
    BoardWarningRegistry.shared.beginSession(config.appBoardId)
    BoardWarningRegistry.shared.onManualClear = { [weak self] boardId, kind in
      DispatchQueue.main.async { self?.onWarningManuallyCleared(boardId: boardId, kind: kind) }
    }
    BoardWarningFailureReporter.shared.beginSession()
    dropoutGrace.clear()
    refreshGpsDemand()
    let board: [String: Any?]?
    do { board = try appData.getBoard(config.appBoardId) }
    catch {
      RecordingStorageFailure.reportRead(operation: "session_board_read", error: error)
      board = nil
    }
    let legalModeEnabled = ((board?["legalMode"] ?? nil) as? [String: Any])?["enabled"] as? Bool ?? false
    let jurisdictionCode =
      ((sessionSettings["legalPolicy"] ?? nil) as? [String: Any])?["jurisdictionCode"] as? String
    let legalSpeeds = jurisdictionCode.flatMap(LegalPolicyCoordinator.shared.current.speeds)
    let alertRules: [AlertRule]
    do { alertRules = try appData.getEnabledAlertRules(config.appBoardId) }
    catch { RecordingStorageFailure.reportRead(operation: "enabled_alert_rules_read", error: error); alertRules = [] }
    alertCoordinator.replaceRules(withLegalModeOverlay(
      alertRules,
      boardId: config.appBoardId,
      enabled: legalModeEnabled,
      warningSpeedKmh: legalSpeeds?.warningSpeedKmh,
      limitSpeedKmh: legalSpeeds?.limitSpeedKmh
    ))
    connectedBoardId = config.appBoardId
    bleId = config.bleId
    boardName = config.name
    boardError = nil
    pendingOnSuccess = onSuccess
    pendingOnError = onError
    connectSettled = false
    liveBatteryPercent = nil
    liveBatteryVoltage = nil
    liveFaultCode = nil
    criticalNotificationFaultCode = nil
    faultSession.resetObservation()
    lastLiveTelemetryRefreshAt = 0
    if let simulatedBoard, let spec = config.replay { prefillReplayWarmup(simulatedBoard, warmupMs: spec.warmupMs) }
    publishPhase()
    engine.markOutdatedIfIncomplete()
    if !devBoardActive {
      SessionResumeStore.shared.save(
        appBoardId: config.appBoardId,
        bleId: config.bleId,
        recordingActive: recordingCoordinator.telemetryRecordingEnabled
      )
    }
    if resume || !appVisible {
      liveActivity.resume(state: currentLiveState())
    } else {
      liveActivity.start(state: currentLiveState())
    }
    return true
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `startBleSession`
  private func failNeedsLink(_ config: BoardConnectConfig, onError: @escaping (String, String) -> Void) {
    let message = "Board Link has no detected transport. Re-link this board"
    if session != nil { endSession(phase: .idle, error: nil) }
    DiagnosticsRecorder.shared.record(eventName: "ble_connect_failed", properties: [
      "board_id": config.appBoardId,
      "ble_id": config.bleId,
      "board_nickname": config.name,
      "operation": "connect",
      "message": "Board Link has no detected transport",
      "error_code": "NEEDS_LINK",
    ])
    boardError = message
    boardLinkCues.failed()
    emit?("onError", ["message": message])
    engine.fail()
    publishPhase()
    onError("NEEDS_LINK", message)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `stopCurrentBoardSession`
  private func endSession(phase: BoardPhase, error: String?, replaced: Bool = false, errorCode: String? = nil) {
    let endedLinkAttemptId = config?.linkAttemptId
    let endedBoardId = config?.appBoardId
    SessionResumeStore.shared.clear()
    clearPendingResume()
    stopGroundClearanceTilt()
    remoteInput.reset()
    powerOffCoordinator.cancel()
    persistLastBattery(percent: latestBatterySoc, voltage: latestBatteryVoltage, now: nowMs(), force: true)
    persistLastOdometer(meters: latestTelemetry?.totalOdometer ?? engine.totalOdometerFallbackM, now: nowMs(), force: true)
    lastOdometerPersistedAt = 0
    latestBatterySoc = nil
    latestTelemetry = nil
    latestBatteryVoltage = nil
    socWindow.reset()
    bmsSeriesRing.clear()
    warningSession.endSession(boardId: endedBoardId)
    recordGpsSessionSummary()
    faultSession.cancelRead()
    engine.endSession()
    config = nil
    boardConfigValues = nil
    motorConfigValues = nil
    motorConfigRequested = false
    watchMoveRelay.cancel()
    lightsCoordinator.clearState()
    recordingCoordinator.finishBoardSession(
      status: replaced ? "stopped" : "disconnected",
      markerType: replaced ? "app_stop" : "disconnected"
    )
    stopPolling()
    reconnectCoordinator.stop()
    configController.onSessionTerminated(error ?? "Board session ended")
    alertCoordinator.stopAllGeiger()
    boardLinkCues.reset()
    alertAudioPlayer.goIdle()
    transport.disconnect()
    simulatedBoard = nil
    virtualBoard?.close()
    virtualBoard = nil
    connectedBoardId = nil
    bleId = nil
    boardName = nil
    boardError = error
    releaseGpsFromSession()
    syncVirtualHeading()
    syncVirtualWorld()
    sessionWeather.onRideEnded()
    endLiveActivity()
    let code = errorCode ?? (error == nil ? "ERROR" : "DISCONNECTED")
    let message = error ?? "Board session ended"
    settleConnect(success: false, code: errorCode ?? (error == nil ? nil : "DISCONNECTED"), message: error)
    if phase == .error { engine.fail() }
    publishPhase()
    if let endedLinkAttemptId { onLinkSessionEnded?(endedLinkAttemptId, code, message) }
  }

  private func settleConnect(success: Bool, code: String?, message: String?) {
    guard !connectSettled else { return }
    connectSettled = true
    if success {
      pendingOnSuccess?()
    } else if let onError = pendingOnError {
      onError(code ?? "ERROR", message ?? "Board session ended")
    }
    pendingOnSuccess = nil
    pendingOnError = nil
  }

  private func publishPhase() {
    let phase = self.phase
    guard publishedPhase != phase else { return }
    publishedPhase = phase
    rideTogether.onBoardPhaseChanged(phase)
    ExternalBatterySessionController.shared.setBoardLink(
      deviceId: bleId,
      connectedBoardId: phase == .connected || phase == .stale ? connectedBoardId : nil
    )
    pushWatchBoard()
    recordingCoordinator.recordState(phase.rawValue)
    onStateChanged?()
    refreshLiveActivity()
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `failSessionTerminal`
  private func fail(code: String, message: String) {
    recordConnectionDiagnostic(
      "ble_connect_failed",
      operation: "connect",
      message: message,
      extra: ["error_code": code]
    )
    settleConnect(success: false, code: code, message: message)
    recordingCoordinator.recordState("error", extra: [("message", message)])
    boardLinkCues.failed()
    emit?("onError", ["message": message])
    endSession(phase: .error, error: message, errorCode: code)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `scheduleAutoReconnect`
  private func beginReconnect(reason: String, restartTransport: Bool = false, retryDelayMs: Int = 0) {
    guard let config, config.autoReconnect else { return }
    alertCoordinator.stopAllGeiger()
    settleConnect(success: false, code: "RECONNECTING", message: "Board unavailable, retrying")
    let wasConnected = phase == .connected || phase == .stale
    recordConnectionDiagnostic(
      "reconnect_scheduled",
      operation: "connect",
      message: reason,
      extra: ["reason": reason, "auto_reconnect_next_attempt": engine.linkAttempt + 1]
    )
    recordingCoordinator.recordConnectionLost(config: config, lastTelemetryAtMs: engine.lastTelemetryAtMs, reason: reason)
    if wasConnected { boardLinkCues.lost() }
    stopPolling()
    faultSession.cancelRead()
    configController.onSessionTerminated("Board connection lost")
    resetIdlePause()
    socWindow.reset()
    bmsSeriesRing.clear()
    boardConfigValues = boardConfigValues?.demotedToProvisional()
    lightsCoordinator.clearState()
    boardConfigReadScheduled = false
    motorConfigValues = motorConfigValues?.demotedToLastKnown()
    motorConfigRequested = false

    boardError = reason
    dropoutGrace.setLinkLost(true)
    let retrying = phase == .reconnecting
    engine.enterReconnecting()
    if retrying { onStateChanged?() }
    reconnectCoordinator.begin(
      session: session,
      deviceId: config.bleId,
      restartTransport: restartTransport,
      retryDelayMs: retryDelayMs
    )
  }

  func onDeviceDiscovered(id: String, name: String, rssi: Int, serviceUUIDs: [String]) {
    emit?("onDevice", [
      "id": id,
      "name": name,
      "rssi": rssi,
      "serviceUUIDs": serviceUUIDs,
    ])
  }

  func onGattRestored(peripheralIds: [String]) {
    guard session == nil else { return }
    guard let marker = pendingResume ?? SessionResumeStore.shared.pending else { return }
    pendingResume = marker
    resumeSession(marker: marker, restoredPeripheralIds: peripheralIds)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardDiscovery.kt `start`
  private func onVirtualHubDevice(_ device: VirtualHubDevice) {
    onDeviceDiscovered(
      id: device.id,
      name: device.name,
      rssi: device.rssi,
      serviceUUIDs: [VescUartUUIDs.service.uuidString.lowercased()]
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardDiscovery.kt `start`
  private func onVirtualHubDeviceLost(_ id: String) {
    emit?("onDeviceLost", ["id": id])
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardDiscovery.kt `reportBluetoothOff`
  func onScanBlocked(_ block: ScanBlock) {
    scanPhase = block.rawValue
    scanError = block.message
    onStateChanged?()
  }

  func onScanResumed() {
    scanPhase = "scanning"
    scanError = nil
    onStateChanged?()
  }

  func onTransportConnected() {
    guard session != nil else { return }
    reconnectCoordinator.stop()
    engine.onTransportConnected()
  }

  func onTransportSubscribing() {
    guard session != nil else { return }
    engine.onTransportSubscribing()
  }

  func onTransportReady() {
    guard let session, engine.onTransportReady() else { return }
    boardError = nil
    settleConnect(success: true, code: nil, message: nil)
    startPolling(session: session)
  }

  func onTransportFailure(code: String, message: String) {
    guard session != nil else { return }
    guard code != "INVALID_DEVICE", code != VirtualBoardError.gone else {
      fail(code: code, message: message)
      return
    }
    guard !reconnectCoordinator.hasPendingFailureRetry else { return }
    recordConnectionDiagnostic(
      "ble_connect_failed",
      operation: "connect",
      message: message,
      extra: ["error_code": code]
    )
    guard config?.autoReconnect == true else {
      fail(code: code, message: message)
      return
    }
    beginReconnect(
      reason: "connect failed",
      restartTransport: true,
      retryDelayMs: reconnectCoordinator.nextFailureRetryDelayMs()
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `completePendingPowerOffIfExpected`
  private func completePendingPowerOffIfExpected() -> Bool {
    guard powerOffCoordinator.consumeExpectedDisconnect() else { return false }
    recordConnectionDiagnostic(
      "board_powered_off",
      operation: "power_off",
      message: "Board powered off"
    )
    if let boardId = config?.appBoardId {
      ManualBoardStop.suppressAutoStart(boardId: boardId)
    }
    endSession(phase: .idle, error: nil)
    return true
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `onTransportDisconnected`
  func onTransportDisconnected(intentional: Bool, status: Int?, message: String?) {
    if intentional { return }
    guard session != nil, let config else { return }
    alertCoordinator.stopAllGeiger()
    engine.onLinkDropped()
    if completePendingPowerOffIfExpected() { return }
    let connecting = !connectSettled
    let lost = connecting ? "Device disconnected during connect" : "Board disconnected unexpectedly"
    recordConnectionDiagnostic(
      connecting ? "ble_connect_failed" : "ble_disconnected_unexpectedly",
      operation: "connect",
      message: lost,
      extra: ["error_code": status, "gatt_status": status]
    )
    guard config.autoReconnect else {
      if connecting {
        fail(code: "DISCONNECTED", message: "\(lost) (status=\(status.map(String.init) ?? "nil"))")
      } else {
        fail(code: "DISCONNECTED", message: "Board disconnected")
      }
      return
    }
    beginReconnect(reason: connecting ? "connect failed" : "board disconnected")
  }

  func onTransportBytes(_ chunk: [UInt8]) {
    guard session != nil else { return }
    engine.onTransportBytes(chunk)
  }

  private func handleFaultFrame(_ frame: RefloatTelemetry, session: BoardSession) {
    alertCoordinator.stopAllGeiger()
    AccessorySessionController.shared.setRiding(false)
    AccessorySessionController.shared.clearLightTelemetry()
    onRefloatFaultFrame(frame.faultCode)
  }

  private func handleTelemetryFrame(_ frame: RefloatTelemetry, session: BoardSession) {
    onRefloatNormalFrame()
    emitTelemetry(frame)
    configController.onRideState(
      BoardRideState(state: frame.state, switchState: frame.switchState, receivedAtMs: frame.lastPacketAt)
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `handleBms`
  private func handleBms(_ bms: BmsTelemetry) {
    emit?("onBms", bms.toMap())
    let seriesCount = config?.batteryConfig?["seriesCount"] as? Int
    warningSession.onBms(boardId: config?.appBoardId, bms: bms, configuredSeriesCount: seriesCount)
    let frame = bmsSeriesRing.append(
      capturedAtMs: bms.capturedAt,
      cellVoltages: bms.cellVoltages,
      balancing: bms.balancing,
      windowMs: bmsSeriesWindowMs()
    )
    if let frame, bmsSeriesFocused {
      emitBmsSeries(mode: "append", frames: [frame])
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `onBoardConfigValues`
  private func onBoardConfigValues(
    _ values: BoardConfigValues,
    origin: BoardConfigOperationOrigin,
    onPersisted: (() -> Void)? = nil
  ) {
    guard values.boardId == config?.appBoardId, linkIntegrity == .trusted else {
      onPersisted?()
      return
    }
    boardConfigValues = values
    syncBoardLightsFromConfig(values)
    alertCoordinator.updateBoardConfigValues(values.values)
    let linkAttemptId = config?.linkAttemptId
    let store = boardConfigStore
    let scheduler = self.scheduler
    configPersistenceQueue.async { [weak self] in
      var freshSave: FreshBoardConfigSave?
      var freshSavedOk = false
      do {
        switch origin {
        case .freshRead:
          freshSave = try store.saveFresh(values)
          freshSavedOk = true
        case .vescapeWrite(let source, let tuneProfileId):
          try store.saveWrite(values, source: source, tuneProfileId: tuneProfileId)
        }
      } catch {
        RecordingStorageFailure.report(operation: "board_config_save", category: "write_failed", error: error)
      }
      scheduler.post {
        if let freshSave {
          if let notice = freshSave.notice {
            self?.emit?("onBoardConfigChangeNotice", ["notice": notice.toMap()])
          }
          if freshSave.tuneProfilesCompleted {
            AppDataRepository.onDataChanged?(AppDataScope.tuneProfiles.rawValue)
          }
        }
        if freshSavedOk, let boardId = values.boardId, let attemptId = linkAttemptId {
          self?.onFreshConfigPersisted?(boardId, .board, attemptId)
        }
        onPersisted?()
      }
    }
    evaluateConfigSafety(values)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `restoreBoardConfigValues`
  private func restoreBoardConfigValues(_ config: BoardConnectConfig) {
    guard let base = config.refloatBaseVersion else { return }
    let boardId = config.appBoardId
    let expectedSession = session
    let store = boardConfigStore
    let scheduler = self.scheduler
    configPersistenceQueue.async { [weak self] in
      let restored: BoardConfigValues?
      do { restored = try store.load(boardId: boardId, refloatBaseVersion: base) }
      catch { RecordingStorageFailure.reportRead(operation: "board_config_restore", error: error); return }
      guard let restored else { return }
      scheduler.post {
        guard let self, let expectedSession, expectedSession === self.session, expectedSession.isActive else { return }
        guard self.config?.appBoardId == boardId, self.config?.refloatBaseVersion == base else { return }
        guard self.linkIntegrity != .mismatched, self.boardConfigValues == nil else { return }
        self.boardConfigValues = restored
        self.syncBoardLightsFromConfig(restored)
        self.alertCoordinator.updateBoardConfigValues(restored.values)
      }
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `restoreMotorConfigValues`
  private func restoreMotorConfigValues(_ config: BoardConnectConfig) {
    let boardId = config.appBoardId
    let expectedSession = session
    let store = motorConfigStore
    let scheduler = self.scheduler
    configPersistenceQueue.async { [weak self] in
      let restored: MotorConfigValues?
      do { restored = try store.loadLatest(boardId: boardId) }
      catch { RecordingStorageFailure.reportRead(operation: "motor_config_restore", error: error); return }
      guard let restored else { return }
      scheduler.post {
        guard let self, let expectedSession, expectedSession === self.session, expectedSession.isActive else { return }
        guard self.config?.appBoardId == boardId, self.linkIntegrity != .mismatched, self.motorConfigValues == nil else { return }
        self.motorConfigValues = restored
      }
    }
  }

  private func clearBoardConfigValues() {
    boardConfigValues = nil
    lightsCoordinator.resetGate()
    motorConfigValues = nil
    alertCoordinator.updateBoardConfigValues([:])
    guard let boardId = config?.appBoardId else { return }
    let bStore = boardConfigStore
    let mStore = motorConfigStore
    configPersistenceQueue.async {
      do { try bStore.clear(boardId: boardId) }
      catch { RecordingStorageFailure.report(operation: "board_config_clear", category: "write_failed", error: error) }
      do { try mStore.clear(boardId: boardId) }
      catch { RecordingStorageFailure.report(operation: "motor_config_clear", category: "write_failed", error: error) }
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `evaluateConfigSafety`
  private func evaluateConfigSafety(_ values: BoardConfigValues) {
    let seriesCount = config?.batteryConfig?["seriesCount"] as? Int
    warningSession.evaluateConfigSafety(
      boardId: config?.appBoardId,
      readNumber: { values.number($0) },
      seriesCount: seriesCount,
      firmwareVersion: vescLiveFirmware
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `onWarningManuallyCleared`
  private func onWarningManuallyCleared(boardId: String, kind: String?) {
    warningSession.onManualClear(activeBoardId: config?.appBoardId, clearedBoardId: boardId, kindWire: kind)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `triggerBoardConfigRead`
  private func triggerBoardConfigRead(_ session: BoardSession) {
    guard session === self.session, session.isActive, !powerOffCoordinator.isPending else { return }
    configController.consumeRead(
      onSuccess: { [weak self, weak session] _ in
        guard let self, let session else { return }
        self.requestMotorConfig(session)
      },
      onError: { [weak self, weak session] code, message in
        guard let self, let session else { return }
        if Self.undecodableBoardConfigCodes.contains(code) {
          self.reportLinkConfigUnavailable(.board, code: code, message: message)
        }
        self.requestMotorConfig(session)
      }
    )
  }

  private static let undecodableBoardConfigCodes: Set<String> = [
    RefloatConfigErrorCode.UNSUPPORTED_SCHEMA.rawValue, RefloatConfigErrorCode.CONFIG_DECODE_FAILED.rawValue,
  ]

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `reportLinkConfigUnavailable`
  private func reportLinkConfigUnavailable(_ kind: BoardLinkConfigKind, code: String, message: String) {
    guard let boardId = config?.appBoardId, let attemptId = config?.linkAttemptId else { return }
    onLinkConfigUnavailable?(boardId, kind, attemptId, code, message)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `requestMotorConfig`
  private func requestMotorConfig(_ session: BoardSession) {
    guard session === self.session, session.isActive, !motorConfigRequested, let transport = config?.transport else { return }
    guard linkIntegrity == .trusted else { return }
    motorConfigRequested = true
    engine.sendPayload(transport.frame([UInt8(COMM_GET_MCCONF)]))
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `handleMcconfPayload`
  private func handleMcconfPayload(_ body: [UInt8]) {
    guard let session, session === self.session, session.isActive, motorConfigRequested else { return }
    guard linkIntegrity == .trusted else { return }
    switch McconfDecoder.decode(body) {
    case .decoded(let signature, let firmware, let values):
      let decoded = MotorConfigValues(
        boardId: config?.appBoardId,
        signature: signature,
        firmware: firmware,
        capturedAtMs: nowMs(),
        freshness: .fresh,
        values: values
      )
      motorConfigValues = decoded
      let linkAttemptId = config?.linkAttemptId
      let store = motorConfigStore
      let scheduler = self.scheduler
      configPersistenceQueue.async { [weak self] in
        do {
          let notice = try store.saveFresh(decoded)
          scheduler.post {
            if let notice {
              self?.emit?("onBoardConfigChangeNotice", ["notice": notice.toMap()])
            }
            if let boardId = decoded.boardId, let attemptId = linkAttemptId {
              self?.onFreshConfigPersisted?(boardId, .motor, attemptId)
            }
          }
        } catch {
          RecordingStorageFailure.report(operation: "motor_config_save", category: "write_failed", error: error)
        }
      }
      NSLog("MCCONF decoded: \(firmware) signature=\(signature) fields=\(values.count)")
    case .unknownSignature(let signature, let byteCount):
      motorConfigValues = nil
      let message = "MCCONF signature \(signature) has no layout (\(byteCount) bytes)"
      NSLog(message)
      reportLinkConfigUnavailable(.motor, code: "MCCONF_UNKNOWN_SIGNATURE", message: message)
    case .malformed(let reason):
      motorConfigValues = nil
      NSLog("MCCONF malformed: \(reason)")
      reportLinkConfigUnavailable(.motor, code: "MCCONF_MALFORMED", message: reason)
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `setBmsSeriesFocused`
  func setBmsSeriesFocused(_ focused: Bool) {
    bmsSeriesFocused = focused
    guard focused else { return }
    emitBmsSeries(
      mode: "snapshot",
      frames: bmsSeriesRing.snapshot(windowMs: bmsSeriesWindowMs(), nowMs: nowMs())
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `setFocusedSeriesMetrics`
  func setFocusedSeriesMetrics(_ metrics: [String]) {
    imuSeriesFocused = metrics.contains("roll")
    engine.setPollIntervalMs(effectivePollIntervalMs())
    liveSeries.setFocusedMetrics(metrics)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `setLiveSeriesMetrics`
  func setLiveSeriesMetrics(_ metrics: [String]) {
    liveSeries.setLiveMetrics(metrics)
  }

  private func bmsSeriesWindowMs() -> Int64 {
    Int64(max(1, config?.liveHistoryLimitMinutes ?? 5)) * 60_000
  }

  private func emitBmsSeries(mode: String, frames: [BmsSeriesFrame]) {
    let cellCount = bmsSeriesRing.cellCount()
    emit?(
      "onBmsSeries",
      [
        "mode": mode,
        "generation": connectionSeq,
        "windowMs": bmsSeriesWindowMs(),
        "cellCount": cellCount,
        "count": frames.count,
        "columns": encodeBmsSeriesColumns(frames, cellCount: cellCount),
      ]
    )
  }

  private var boardConfigReadScheduled = false
  private var motorConfigRequested = false

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `motorConfigValues`
  private var motorConfigValues: MotorConfigValues? {
    didSet {
      let motorValues: [String: Any] = motorConfigValues?.values ?? [:]
      alertCoordinator.updateMotorConfigValues(motorValues)
      emit?("onMotorConfigValues", ["values": motorConfigValues?.toBridgeMap()])
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `motorConfigValuesMap`
  func motorConfigValuesMap() -> [String: Any?]? {
    motorConfigValues?.toBridgeMap()
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `boardConfigValues`
  private var boardConfigValues: BoardConfigValues? {
    didSet { emit?("onBoardConfigValues", ["values": boardConfigValues?.toBridgeMap()]) }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `boardConfigValuesMap`
  func boardConfigValuesMap() -> [String: Any?]? {
    boardConfigValues?.toBridgeMap()
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `currentBoardConfigValues`
  func currentBoardConfigValues() -> BoardConfigValues? {
    boardConfigValues
  }

  private var vescLiveFirmware: String?

  private func handleLinkIntegrityChanged(_ next: LinkIntegrity) {
    onStateChanged?()
    pushWatchBoard()
    if next == .trusted { scheduleBoardConfigRead() }
    if next == .mismatched { clearBoardConfigValues() }
  }

  private func scheduleBoardConfigRead() {
    guard !boardConfigReadScheduled, let session else { return }
    boardConfigReadScheduled = true
    let checkId = session.linkIntegrityCheckId
    scheduler.postDelayedForSession(
      session,
      delayMs: Int64(configSafetyReadDelaySeconds * 1000),
      isCurrent: { [weak self] in self?.engine.isCurrent($0) ?? false }
    ) { [weak self] session in
      guard let self, session.linkIntegrityCheckId == checkId else { return }
      self.triggerBoardConfigRead(session)
    }
  }

  private func handleBoardReady() {
    reconnectCoordinator.resetFailureAttempts()
    boardError = nil
    if let config {
      recordingCoordinator.markBoardReady(config: config)
      syncResumeMarkerRecording()
    }
    alertAudioPlayer.wake()
    boardLinkCues.ready()
    dropoutGrace.setLinkLost(false)
    sessionWeather.onBoardReady()
  }

  private func emitTelemetry(_ telemetry: RefloatTelemetry) {
    var tick = telemetry.toMap()
    let batteryPercent = batteryEstimator.estimateBatteryPercent(
      voltageV: telemetry.batteryVoltage,
      config: config?.batteryConfig,
      batteryCurrentA: telemetry.batteryCurrent
    )
    let batteryEstimate = batteryPercent.map { socWindow.median(percent: $0, nowMs: telemetry.lastPacketAt) }
    tick["batteryPercent"] = batteryEstimate
    latestBatterySoc = batteryEstimate
    latestBatteryVoltage = telemetry.batteryVoltage
    latestTelemetry = telemetry
    persistLastBattery(percent: batteryEstimate, voltage: telemetry.batteryVoltage, now: telemetry.lastPacketAt)
    persistLastOdometer(meters: telemetry.totalOdometer, now: telemetry.lastPacketAt)
    tick["generation"] = connectionSeq
    tick["remoteTilt"] = remoteTiltState()
    if let latestPreciseLocation = locationTracker.latestPreciseLocation {
      tick["location"] = latestPreciseLocation.map
    }

    let firedAlerts = alertCoordinator.evaluate(
      telemetry: telemetry,
      batteryPercent: batteryEstimate,
      allowGeiger: engine.isPolling,
      onDiagnostic: { [weak self] name, props in self?.recordAlertDiagnostic(name, props) }
    )
    if !firedAlerts.isEmpty {
      tick["firedAlerts"] = firedAlerts
    }
    updateLiveBattery(percent: batteryEstimate, voltage: telemetry.batteryVoltage, now: telemetry.lastPacketAt)
    let peaks = liveSeries.add(tick)
    var liveTick = tick
    liveTick["speedPeak"] = peaks.speed
    liveTick["dutyPeak"] = peaks.duty
    emit?("onLiveTick", liveTick)

    if let capture = telemetryCapture(telemetry) {
      updateIdlePause(capture)
      let engaged = isRefloatEngaged(state: capture.telemetry.state)
      boardLinkCues.sample(engaged: engaged)
      AccessorySessionController.shared.setRiding(engaged)
      AccessorySessionController.shared.setLightTelemetry(speedKmh: telemetry.speed, riding: engaged)
      if !idlePauseDetector.isPaused {
        recordingCoordinator.recordTelemetry(capture)
      }
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `persistLastBattery`
  private func persistLastBattery(percent: Double?, voltage: Double?, now: Int64, force: Bool = false) {
    guard let percent else { return }
    guard let boardId = config?.appBoardId else { return }
    if !force && now - lastBatteryPersistedAt < 30_000 { return }
    do {
      try appData.updateLastBattery(boardId: boardId, percent: percent, voltage: voltage, atMs: now)
      lastBatteryPersistedAt = now
      pushWatchLastBattery()
    } catch {
      RecordingStorageFailure.report(operation: "last_battery_save", category: "write_failed", error: error)
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `persistLastOdometer`
  private func persistLastOdometer(meters: Double?, now: Int64, force: Bool = false) {
    guard let meters, meters.isFinite, meters >= 0 else { return }
    guard let boardId = config?.appBoardId else { return }
    if !force && now - lastOdometerPersistedAt < 30_000 { return }
    lastOdometerPersistedAt = now
    do {
      try appData.updateLastOdometer(boardId: boardId, meters: meters, atMs: now)
    } catch {
      RecordingStorageFailure.report(operation: "last_odometer_save", category: "write_failed", error: error)
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchLastBatteryPusher.kt
  func pushWatchLastBattery() {
    do {
      let id = try appData.getSettings()["selectedBoardId"] as? String
      watchMirror.pushLastBattery(.selected(boardId: id, board: try id.flatMap { try appData.getBoard($0) }))
    } catch {
      RecordingStorageFailure.reportRead(operation: "watch_last_battery_read", error: error)
    }
  }

  private func recordAlertDiagnostic(_ name: String, _ props: [String: Any?]) {
    DiagnosticsRecorder.shared.record(eventName: name, properties: props)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/diagnostics/DiagnosticsRecorder.kt `recordLocalDiagnostic`
  private func recordConnectionDiagnostic(
    _ eventName: String,
    operation: String,
    message: String,
    extra: [String: Any?] = [:]
  ) {
    var properties: [String: Any?] = ["operation": operation, "message": message]
    properties.merge(extra) { _, new in new }
    recordSessionDiagnostic(eventName, properties: properties)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/diagnostics/DiagnosticsRecorder.kt `diagnosticProperties`
  private func recordSessionDiagnostic(_ eventName: String, properties: [String: Any?]) {
    var props: [String: Any?] = [
      "board_id": connectedBoardId ?? config?.appBoardId,
      "ble_id": bleId ?? config?.bleId,
      "board_nickname": boardName ?? config?.name,
      "phase": phase.rawValue,
      "previous_board_phase": phase.rawValue,
      "current_board_phase": phase.rawValue,
      "connection_seq": connectionSeq,
      "connect_attempt": reconnectCoordinator.connectAttempt,
      "auto_reconnect_attempt": engine.linkAttempt,
      "auto_reconnect_enabled": config?.autoReconnect,
      "can_id": config?.transport?.canId,
      "direct_connection": config?.transport == .direct,
      "last_sent_command": engine.lastSentCommand,
      "last_received_command_byte": engine.lastReceivedCommand,
      "last_telemetry_timestamp": engine.lastTelemetryAtMs,
    ]
    props.merge(properties) { _, new in new }
    DiagnosticsRecorder.shared.record(eventName: eventName, properties: props)
  }

  func startWatchMirror() {
    watchMirror.start()
    pushWatchLastBattery()
    reloadWatchSettings()
    pushWatchBoard()
    removeRideNoticesListener = RideNotices.shared.addListener { [weak self] in self?.watchMirror.pushRideNotices($0) }
    watchMirror.pushRideNotices(RideNotices.shared.current)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchCommandListenerService.kt `routeWatchCommand`
  func acceptWatchCommand(_ command: WatchCommand) {
    switch command {
    case .mirrorAwake: break
    case .lights(let switchValue, let on): watchLightsRelay.accept(switchValue, on: on)
    case .move(let direction): watchMoveRelay.accept(direction)
    case .tiltLock(let value): watchTiltLock(value)
    case .tiltCancel: watchTiltCancel()
    case .dismissNotice(let id, let rev): RideNotices.shared.dismiss(id: id, rev: rev)
    }
  }

  func reloadWatchSettings() {
    if let strength = watchMirror.reloadSettings(from: appData) { boardMoveStrengthPercent = strength }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `watchSnapshot`
  private func watchSnapshot() -> WatchSnapshot {
    let current = latestTelemetry
    let progress = NavigationController.shared.currentProgress
    let rider = locationTracker.riderPosition
    let offset: (east: Double, north: Double)? = {
      guard progress != nil, let origin = WatchRouteMirror.shared.origin, let rider else { return nil }
      return watchOffsetMeters(
        origin: origin,
        point: WatchGeoPoint(latitude: rider.latitude, longitude: rider.longitude)
      )
    }()
    return WatchSnapshot(
      speed: current?.speed,
      dutyCycle: current?.dutyCycle,
      // TODO(ios parity): Android nulls duty while the live sample is excluded from `max_duty`. iOS
      // decides that exclusion at bucket-build time, not per live sample, so there is no live flag
      // to read here and the wrist shows raw duty.
      dutyExcluded: current == nil,
      batterySoc: current != nil ? latestBatterySoc : nil,
      motorTemp: current?.tempMotor,
      ctrlTemp: current?.tempMosfet,
      navBearingDeg: offset != nil ? progress?.bearingDeg : nil,
      navDistanceM: offset != nil ? progress?.remainingMeters : nil,
      riderEastM: offset?.east,
      riderNorthM: offset?.north,
      courseDeg: rider?.courseDeg,
      routeSpanM: WatchRouteMirror.shared.viewportSpanM,
      remoteTilt: current != nil ? remoteTiltController.currentValue : nil,
      tiltControl: watchTiltControl(),
      trail: watchTrail(
        rider: rider.map { WatchGeoPoint(latitude: $0.latitude, longitude: $0.longitude) },
        history: locationTracker.recentLocations
      ),
      mapPosition: rider.map { WatchMapPosition(latitude: $0.latitude, longitude: $0.longitude) },
      riderSpeedMps: rider?.speedMps
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `rideTogetherFrame`
  private func rideTogetherFrame() -> RideTogetherFrame? {
    rideTogether.watchFrame(
      rider: locationTracker.riderPosition,
      viewportSpanM: WatchRouteMirror.shared.viewportSpanM,
      nowMs: Int64(Date().timeIntervalSince1970 * 1000)
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `watchTiltControl`
  private func watchTiltControl() -> WatchTiltControl {
    switch remoteInput.manualBlocker {
    case .sensor: return .sensor
    case .move: return .move
    default:
      if !engine.firmwareCommandsTrusted { return .blocked }
      return remoteInput.owner == .manual ? .manual : .free
    }
  }

  nonisolated private func recordWatchDiagnostic(_ name: String, _ props: [String: Any?]) {
    DiagnosticsRecorder.shared.record(eventName: name, properties: props)
  }

  private func currentLiveState() -> RideActivityAttributes.ContentState {
    RideActivityContent.state(
      deviceName: boardName ?? config?.name,
      phase: phase,
      batteryPercent: liveBatteryPercent,
      batteryVoltage: liveBatteryVoltage,
      faultCode: liveFaultCode,
      notice: liveActivityNoticeContent()
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `presenter`
  private func liveActivityNoticeContent() -> RideNoticeContent? {
    guard let content = liveActivityNotice?.content else { return nil }
    if let expiresAt = content.expiresAt, expiresAt <= Int64(Date().timeIntervalSince1970 * 1000) { return nil }
    return content
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `onRideNoticesChanged`
  private func onRideNoticesChanged(_ notices: [RideNotice]) {
    let top = notices.first
    let shown = liveActivityNotice
    liveActivityNotice = top
    guard top?.id != shown?.id || top?.rev != shown?.rev || top?.content.title != shown?.content.title
      || top?.content.severity != shown?.content.severity
    else { return }
    refreshLiveActivity()
  }

  private func refreshLiveActivity() {
    liveActivity.update(currentLiveState())
  }

  func reapOrphanLiveActivities() {
    guard !liveActivityIsClaimed else { return }
    liveActivity.reapOrphans()
  }

  private var liveActivityIsClaimed: Bool {
    session?.isActive == true || pendingResume != nil
  }

  func endOrphanLiveActivity() {
    guard !liveActivityIsClaimed else { return }
    liveActivity.end()
  }

  @MainActor
  func waitForLiveActivityDismissal() async {
    await liveActivity.waitForDismissal()
  }

  private func endLiveActivity() {
    liveActivity.end()
    liveBatteryPercent = nil
    liveBatteryVoltage = nil
    liveFaultCode = nil
    lastLiveTelemetryRefreshAt = 0
  }

  /// @platform-diff iOS throttles Live Activity voltage updates to 1s while refreshing immediately
  /// on percent changes; Android gates notification telemetry updates via NotificationUpdateGate.
  private func updateLiveBattery(percent: Double?, voltage: Double?, now: Int64) {
    let steppedPercent = percent.map { Int($0.rounded()) }
    let steppedVoltage = voltage.map { ($0 * 10).rounded() / 10 }
    let percentChanged = steppedPercent != liveBatteryPercent
    let voltageChanged = steppedVoltage != liveBatteryVoltage
    guard percentChanged || voltageChanged else { return }
    liveBatteryPercent = steppedPercent
    liveBatteryVoltage = steppedVoltage
    if percentChanged || now - lastLiveTelemetryRefreshAt >= liveTelemetryRefreshMinMs {
      lastLiveTelemetryRefreshAt = now
      refreshLiveActivity()
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `readVescFaultLog`
  func readVescFaultLog(
    boardId: String,
    onSuccess: @escaping (String) -> Void,
    onError: @escaping (String, String) -> Void
  ) {
    faultSession.readFaultLog(
      boardId: boardId,
      phase: phase,
      activeBoardId: config?.appBoardId,
      linkIntegrity: linkIntegrity,
      lastTelemetryAtMs: engine.lastTelemetryAtMs,
      speedKmh: latestTelemetry?.speed,
      session: session,
      transport: config?.transport,
      isCurrentSession: { [weak self] in self?.engine.isCurrent($0) ?? false },
      sendPayload: { [weak self] payload, session in
        self?.sendPayloadWithRetry(payload, session: session)
      },
      onSuccess: onSuccess,
      onError: onError
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `wireFaultCaptures`
  private func wireFaultCaptures() {
    let captures = VescFaultCaptureCoordinator.shared
    captures.recentWindow = { [weak self] in self?.liveSeries.recentSnapshot() ?? [] }
    captures.setCollectionEnabled(VescFaultCoordinator.shared.collectionEnabled)
    VescFaultCoordinator.shared.onOccurrenceOpened = { occurrence in
      captures.capturePast(
        occurrenceId: occurrence.id,
        boardId: occurrence.boardId,
        openedAtMs: occurrence.occurredAtMs
      )
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `onRefloatFaultFrame`
  private func onRefloatFaultFrame(_ code: Int) {
    updateLiveFault(activeCode: code)
    guard let boardId = config?.appBoardId else { return }
    guard faultSession.shouldDispatchFault(code: code) else { return }
    VescFaultCoordinator.shared.onActiveFault(boardId: boardId, code: code)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `onRefloatNormalFrame`
  private func onRefloatNormalFrame() {
    updateLiveFault(activeCode: nil)
    guard faultSession.shouldDispatchNormal() else { return }
    guard let boardId = config?.appBoardId else { return }
    VescFaultCoordinator.shared.onFaultCleared(boardId: boardId)
  }

  private func updateLiveFault(activeCode: Int?) {
    if let activeCode {
      guard liveFaultCode != activeCode else { return }
      liveFaultCode = activeCode
      presentCriticalFaultNotificationIfAllowed(faultCode: activeCode)
    } else {
      guard liveFaultCode != nil else { return }
      liveFaultCode = nil
      criticalNotificationFaultCode = nil
    }
    refreshLiveActivity()
  }

  private func presentCriticalFaultNotificationIfAllowed(faultCode: Int) {
    #if os(iOS)
    guard !appVisible else {
      criticalNotificationFaultCode = faultCode
      return
    }
    guard criticalNotificationFaultCode != faultCode else { return }
    criticalNotificationFaultCode = faultCode

    let displayName = criticalNotificationBoardName()
    let identifier = "vescape.criticalRideFault.\(connectionSeq).\(faultCode)"
    UNUserNotificationCenter.current().getNotificationSettings { settings in
      guard Self.allowsCriticalNotificationDelivery(settings.authorizationStatus) else { return }
      let notification = UNMutableNotificationContent()
      notification.title = "Ride fault detected"
      notification.body = faultCode > 0
        ? "\(displayName) reported fault code \(faultCode)."
        : "\(displayName) reported a fault."
      notification.sound = .default
      notification.interruptionLevel = .timeSensitive
      UNUserNotificationCenter.current().add(UNNotificationRequest(
        identifier: identifier,
        content: notification,
        trigger: nil
      ))
    }
    #else
    criticalNotificationFaultCode = faultCode
    #endif
  }

  private func criticalNotificationBoardName() -> String {
    let rawName = boardName ?? config?.name
    let trimmed = rawName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return trimmed.isEmpty ? "VESC" : trimmed
  }

  nonisolated private static func allowsCriticalNotificationDelivery(_ status: UNAuthorizationStatus) -> Bool {
    switch status {
    case .authorized, .provisional, .ephemeral:
      return true
    case .notDetermined, .denied:
      return false
    @unknown default:
      return false
    }
  }

  private func telemetryCapture(_ telemetry: RefloatTelemetry) -> TelemetryCapture? {
    guard let config else { return nil }
    let canId = config.transport?.canId
    return TelemetryCapture(
      capturedAtMs: telemetry.lastPacketAt,
      elapsedRealtimeMs: elapsedMs(),
      boardId: config.appBoardId,
      canId: canId,
      telemetry: telemetry,
      location: telemetryLocationFreshEnoughToRecord(
        locationTracker.livePreciseLocation,
        capturedAtMs: telemetry.lastPacketAt
      )
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `replayedLocation`
  private func replayedLocation(_ fix: ReplayLocation, atMs: Int64) -> TelemetryLocationCapture {
    TelemetryLocationCapture(
      latitude: fix.latitude,
      longitude: fix.longitude,
      speedMps: fix.speedMps,
      bearingDeg: fix.bearingDeg,
      accuracyM: fix.accuracyM,
      altitudeM: fix.altitudeM,
      timestamp: atMs,
      precise: isPreciseGpsFix(accuracyM: fix.accuracyM)
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `prefillReplayWarmup`
  private func prefillReplayWarmup(_ board: SimulatedBoard, warmupMs: Int64) {
    let startedAt = Self.wallMs()
    let oldest = startedAt - Int64(config?.liveHistoryLimitMinutes ?? 5) * 60_000
    for event in board.warmup {
      let stamp = startedAt - (warmupMs - event.t)
      if stamp < oldest { continue }
      switch event {
      case let .frame(_, payload): prefillFrame(payload, stamp: stamp)
      case let .fix(fix): locationTracker.prefill(replayedLocation(fix, atMs: stamp))
      case .configWrite: break
      }
    }
  }

  private func prefillFrame(_ payload: [UInt8], stamp: Int64) {
    switch Int(payload[0]) {
    case COMM_BMS_GET_VALUES:
      guard let bms = parseBmsValues(payload, packetAt: stamp) else { return }
      bmsSeriesRing.append(
        capturedAtMs: bms.capturedAt,
        cellVoltages: bms.cellVoltages,
        balancing: bms.balancing,
        windowMs: bmsSeriesWindowMs()
      )
    case COMM_CUSTOM_APP_DATA:
      guard
        let telemetry = parseRefloatGetAllData(payload: payload, avgLatency: nil, packetAt: stamp, pullRateHz: nil),
        !telemetry.hasFault
      else { return }
      var sample = telemetry.toMap()
      sample["batteryPercent"] = batteryEstimator.estimateBatteryPercent(
        voltageV: telemetry.batteryVoltage,
        config: config?.batteryConfig,
        batteryCurrentA: telemetry.batteryCurrent
      ).map { socWindow.median(percent: $0, nowMs: stamp) }
      liveSeries.prefill(sample)
    default:
      break
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `stopCurrentBoardSession`
  private func releaseGpsFromSession() {
    _ = syncGpsSource()
    dropoutGrace.clear()
    refreshGpsDemand()
  }

  private func onLocationUpdated(_ incoming: TelemetryLocationCapture) {
    gpsDiagnostics.recordFix(precise: incoming.precise, atMs: nowMs())
    let trailReset = locationTracker.awaitingSimulatedFix
    let location = locationTracker.onLocationUpdated(incoming, persist: !simulatedGpsOwned)
    recordRideTrackFix(location)
    sessionWeather.onPosition(latitude: location.latitude, longitude: location.longitude)
    rideTogether.onLocationFix(latitude: location.latitude, longitude: location.longitude)
    var payload = location.map
    if trailReset { payload["trailReset"] = true }
    emit?("onLocation", payload)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `recordRideTrackFix`
  private func recordRideTrackFix(_ location: TelemetryLocationCapture) {
    guard !idlePauseDetector.isPaused else { return }
    recordingCoordinator.recordGpsFix(location)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `recordGpsSessionSummary`
  private func recordGpsSessionSummary() {
    guard let summary = gpsDiagnostics.finish(endedAtMs: nowMs()) else { return }
    recordConnectionDiagnostic(
      "gps_session_summary",
      operation: "gps",
      message: "GPS Board Session summary",
      extra: [
        "recording_enabled": recordingCoordinator.telemetryRecordingEnabled,
        "updates_started": gpsMonitor.updatesStarted,
        "fix_count": summary.fixCount,
        "precise_fix_count": summary.preciseFixCount,
        "first_fix_delay_ms": summary.firstFixDelayMs,
        "first_precise_fix_delay_ms": summary.firstPreciseFixDelayMs,
        "last_fix_age_ms": summary.lastFixAgeMs,
        "duration_ms": summary.durationMs,
        "authorization": gpsMonitor.authorization,
        "accuracy_authorization": gpsMonitor.accuracyAuthorization,
        "last_error": gpsError,
      ]
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `startPolling`
  private func startPolling(session: BoardSession) {
    engine.stopPolling()
    idlePauseDetector.reset()
    guard engine.startPolling(pollIntervalMs: effectivePollIntervalMs()) else { return }
    liveSeries.start()
    startGroundClearanceTilt(session: session)
  }

  internal func startPollingForTesting() {
    if let session { startPolling(session: session) }
  }

  internal func stopPollingForTesting() {
    stopPolling()
  }

  private func stopPolling() {
    engine.stopPolling()
    alertCoordinator.stopAllGeiger()
    stopGroundClearanceTilt()
    AccessorySessionController.shared.setRiding(false)
    AccessorySessionController.shared.clearLightTelemetry()
    idlePauseDetector.reset()
    liveSeries.stop()
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `effectivePollIntervalMs`
  private func effectivePollIntervalMs() -> Int64 {
    VescapeCore.effectivePollIntervalMs(
      configuredPollIntervalMs: Int64(max(0, config?.pollIntervalMs ?? 0)),
      idlePaused: idlePauseDetector.isPaused,
      appVisible: appVisible,
      imuSeriesFocused: imuSeriesFocused
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `updateIdlePause`
  private func updateIdlePause(_ capture: TelemetryCapture) {
    guard recordingCoordinator.telemetryRecordingEnabled else {
      if idlePauseDetector.isPaused {
        resetIdlePause()
        onStateChanged?()
      }
      return
    }
    let transition = idlePauseDetector.onSample(state: capture.telemetry.state)
    guard let transition else { return }
    if transition == .paused, let config {
      recordingCoordinator.recordIdlePauseMarker(config: config)
    }
    engine.setPollIntervalMs(effectivePollIntervalMs())
    refreshGpsDemand()
    onStateChanged?()
  }

  private func resetIdlePause() {
    let wasPaused = idlePauseDetector.isPaused
    idlePauseDetector.reset()
    engine.setPollIntervalMs(effectivePollIntervalMs())
    if wasPaused { refreshGpsDemand() }
  }

  @discardableResult
  private func sendPayloadWithRetry(_ payload: [UInt8], session: BoardSession?) -> Bool {
    engine.sendPayloadWithRetry(payload, session: session)
  }

  private func restartPollingForConfigRead() {
    guard let session, session.isActive else { return }
    startPolling(session: session)
  }

  fileprivate func configSnapshot() -> ConfigConnectionSnapshot {
    ConfigConnectionSnapshot(
      phase: phase,
      appBoardId: config?.appBoardId,
      transport: config?.transport,
      fwVersion: vescLiveFirmware,
      refloatVersion: config?.refloatVersion,
      refloatBaseVersion: config?.refloatBaseVersion,
      linkIntegrity: linkIntegrity,
      boardConfigValues: lightsCoordinator.isEchoPending ? boardConfigValues?.demotedToProvisional() : boardConfigValues,
      rideState: latestTelemetry.map { BoardRideState(state: $0.state, switchState: $0.switchState, receivedAtMs: $0.lastPacketAt) },
      isSessionActive: phase == .connected && session?.isActive == true && config != nil
    )
  }

  fileprivate func isConfigPollingActive() -> Bool { engine.isPolling }
  fileprivate func stopConfigPolling() { stopPolling() }
  fileprivate func startConfigPolling() { restartPollingForConfigRead() }
  fileprivate func sendConfigPayload(_ payload: [UInt8], tag: String?) -> Bool { engine.sendPayload(payload, tag: tag) }
  fileprivate func cancelQueuedConfigPayloads(tag: String) { transport.cancelQueuedPayloads(tag: tag) }
  fileprivate func captureConfigDiagnostic(_ name: String, properties: [String: Any?]) {
    recordConnectionDiagnostic(name, operation: "config_rw", message: properties["message"] as? String ?? name, extra: properties)
  }
  fileprivate func handleBoardConfigValues(_ values: BoardConfigValues, origin: BoardConfigOperationOrigin, onPersisted: (() -> Void)?) {
    onBoardConfigValues(values, origin: origin, onPersisted: onPersisted)
  }
  fileprivate func demoteBoardConfigWriteBase() {
    boardConfigValues = boardConfigValues?.demotedToProvisional()
  }

  private func nowMs() -> Int64 { Self.wallMs() }
  nonisolated private static func wallMs() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
  private func elapsedMs() -> Int64 { Int64(ProcessInfo.processInfo.systemUptime * 1000.0) }
}

extension BoardSessionController: BoardWarningSessionSink {
  func onFinding(boardId: String, kind: BoardWarningKind, severity: BoardWarningSeverity, payloadJson: String) {
    BoardWarningRegistry.shared.reportFinding(
      boardId: boardId,
      kind: kind,
      severity: severity,
      payloadJson: payloadJson
    )
  }

  func onConfigSafetyReport(boardId: String, report: ConfigSafetyReport, retiredWire: [String]) {
    for finding in report.findings {
      BoardWarningRegistry.shared.reportFinding(
        boardId: boardId,
        kind: finding.kind,
        severity: finding.severity,
        payloadJson: finding.payloadJson
      )
    }
    for kind in report.cleanKinds {
      BoardWarningRegistry.shared.reportCleanEvaluation(boardId: boardId, kind: kind)
    }
    for wire in retiredWire {
      BoardWarningRegistry.shared.reportCleanEvaluation(boardId: boardId, kind: wire)
    }
  }

  func onSessionEndClean(boardId: String, cleanKinds: [BoardWarningKind]) {
    for kind in cleanKinds {
      BoardWarningRegistry.shared.reportCleanEvaluation(boardId: boardId, kind: kind)
    }
  }

  func onEvaluationFailure(site: String, error: Error) {
    let operation = switch site {
    case "cell_spread": "cell_spread_payload_encode"
    case "battery_config_mismatch": "battery_mismatch_payload_encode"
    default: "config_safety_payload_encode"
    }
    UnexpectedNativeError.report(operation: operation, category: "serialization", error: error)
  }
}

@MainActor
enum BoardSessionCommands {
  @discardableResult
  static func stopRide(controller: BoardSessionController? = nil) async -> Bool {
    let controller = controller ?? .shared
    let accepted = ManualBoardStop(
      defaults: .standard,
      activeBoardId: { controller.manualStopBoardId },
      stop: { controller.stopBoard() }
    ).perform()
    if !accepted { controller.endOrphanLiveActivity() }
    await controller.waitForLiveActivityDismissal()
    return accepted
  }
}

private extension BoardConnectConfig {
  func linkIdentity() -> LinkIdentity {
    LinkIdentity(
      linkVersion: linkVersion,
      hasBms: hasBms,
      firmware: vescFirmwareVersion,
      refloatVersion: refloatVersion,
      refloatBaseVersion: refloatBaseVersion
    )
  }

  /// @platform-diff CoreBluetooth `connect` never times out on its own and pairs lazily, so iOS waits
  /// longer for the first link than Android's GATT connect.
  private static let connectTimeoutMs: Int64 = 20_000

  func sessionSpec(transport: BoardTransport) -> BoardSessionSpec {
    BoardSessionSpec(
      transport: transport,
      hasBms: hasBms == true,
      linkIdentity: linkIdentity(),
      connectTimeoutMs: Self.connectTimeoutMs
    )
  }
}

extension BoardSessionController: BoardSessionEngineListener {
  func onRxChunk(_ chunk: [UInt8]) {
    recordingCoordinator.recordChunk(direction: "rx", bytes: chunk)
  }

  func onTelemetry(_ frame: RefloatTelemetry, session: BoardSession) {
    handleTelemetryFrame(frame, session: session)
  }

  func onFaultFrame(_ frame: RefloatTelemetry, session: BoardSession) {
    handleFaultFrame(frame, session: session)
  }

  func onTelemetryParseFailed(_ payload: [UInt8]) {}

  func onBms(_ bms: BmsTelemetry) {
    handleBms(bms)
  }

  func onFirmwareVersion(_ version: String) {
    vescLiveFirmware = version
    onStateChanged?()
  }

  func onOdometer(_ meters: Double) {
    persistLastOdometer(meters: meters, now: nowMs())
  }

  func onLinkIntegrityChanged(_ integrity: LinkIntegrity) {
    handleLinkIntegrityChanged(integrity)
  }

  func onLightsEcho(_ lights: BoardLightsState) {
    onBoardLightsEcho(lights)
  }

  func onConfigPayload(_ payload: [UInt8]) {
    _ = configController.onPayload(payload)
  }

  func onMcconfPayload(_ body: [UInt8]) {
    handleMcconfPayload(body)
  }

  func onPrintPayload(_ body: [UInt8]) {
    faultSession.onPrintPayload(body)
  }

  func onPhaseChanged(_ phase: BoardPhase) {
    publishPhase()
  }

  func onBoardReady() {
    handleBoardReady()
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `handleConnectTimeout`
  func onConnectTimeout(stage: BoardPhase, elapsedMs: Int64, timeoutMs: Int64) {
    let message = "Timed out connecting to board"
    guard config?.autoReconnect == true else {
      fail(code: "CONNECT_TIMEOUT", message: message)
      return
    }
    recordConnectionDiagnostic(
      "ble_connect_failed",
      operation: "connect",
      message: message,
      extra: ["error_code": "CONNECT_TIMEOUT"]
    )
    settleConnect(success: false, code: "CONNECT_TIMEOUT", message: message)
    beginReconnect(reason: message, restartTransport: true)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `handleBoardReadyTimeout`
  func onBoardReadyTimeout(timeoutMs: Int64) {
    guard config?.autoReconnect == true else {
      fail(code: "BOARD_READY_TIMEOUT", message: "Board telemetry unavailable")
      return
    }
    beginReconnect(reason: "board telemetry unavailable", restartTransport: true)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `handleTelemetryStale`
  func onTelemetryStale(lastTelemetryAtMs: Int64?) {
    alertCoordinator.stopAllGeiger()
    if completePendingPowerOffIfExpected() { return }
    guard config?.autoReconnect == true else {
      fail(code: "TELEMETRY_STALE", message: "Telemetry stale")
      return
    }
    beginReconnect(reason: "telemetry stale", restartTransport: true)
  }
}

private final class SessionConfigRWPort: ConfigRWControllerPort {
  private weak var controller: BoardSessionController?

  init(controller: BoardSessionController) {
    self.controller = controller
  }

  func connection() -> ConfigConnectionSnapshot {
    MainActor.assumeIsolated {
      controller?.configSnapshot() ?? ConfigConnectionSnapshot(
        phase: .idle,
        appBoardId: nil,
        transport: nil,
        fwVersion: nil,
        refloatVersion: nil,
        refloatBaseVersion: nil,
        linkIntegrity: .unknown,
        isSessionActive: false
      )
    }
  }

  func isPollingActive() -> Bool {
    MainActor.assumeIsolated { controller?.isConfigPollingActive() ?? false }
  }

  func stopPolling() {
    MainActor.assumeIsolated { controller?.stopConfigPolling() }
  }

  func startPolling() {
    MainActor.assumeIsolated { controller?.startConfigPolling() }
  }

  func sendPayload(_ payload: [UInt8], tag: String?) -> Bool {
    MainActor.assumeIsolated { controller?.sendConfigPayload(payload, tag: tag) ?? false }
  }

  func cancelQueuedPayloads(tag: String) {
    MainActor.assumeIsolated { controller?.cancelQueuedConfigPayloads(tag: tag) }
  }

  func captureDiagnostic(_ name: String, properties: [String: Any?]) {
    MainActor.assumeIsolated { controller?.captureConfigDiagnostic(name, properties: properties) }
  }

  func loadProfile(_ profileId: String) throws -> [String: Any?]? {
    do { return try TuneProfileStore.shared.getTuneProfile(profileId) }
    catch {
      RecordingStorageFailure.reportRead(operation: "board_tune_profile_read", error: error)
      throw error
    }
  }

  func onBoardConfigValues(
    _ values: BoardConfigValues,
    origin: BoardConfigOperationOrigin,
    onPersisted: (() -> Void)?
  ) {
    MainActor.assumeIsolated {
      controller?.handleBoardConfigValues(values, origin: origin, onPersisted: onPersisted)
    }
  }

  func demoteWriteBase() {
    MainActor.assumeIsolated { controller?.demoteBoardConfigWriteBase() }
  }
}
