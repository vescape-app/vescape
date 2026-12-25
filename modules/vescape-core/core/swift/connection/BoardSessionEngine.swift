import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardSessionEngine.kt `BoardSessionSpec`
public struct BoardSessionSpec {
  public let transport: BoardTransport?
  public let hasBms: Bool
  public let linkIdentity: LinkIdentity
  public let connectTimeoutMs: Int64

  public init(transport: BoardTransport?, hasBms: Bool, linkIdentity: LinkIdentity, connectTimeoutMs: Int64) {
    self.transport = transport
    self.hasBms = hasBms
    self.linkIdentity = linkIdentity
    self.connectTimeoutMs = connectTimeoutMs
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardSessionEngine.kt `BoardSessionEngineListener`
@MainActor
public protocol BoardSessionEngineListener: AnyObject {
  func onRxChunk(_ chunk: [UInt8])
  func onTelemetry(_ frame: RefloatTelemetry, session: BoardSession)
  func onFaultFrame(_ frame: RefloatTelemetry, session: BoardSession)
  func onTelemetryParseFailed(_ payload: [UInt8])
  func onBms(_ bms: BmsTelemetry)
  func onFirmwareVersion(_ version: String)
  func onControllerId(_ controllerId: String)
  func onOdometer(_ meters: Double)
  func onLinkIntegrityChanged(_ integrity: LinkIntegrity)
  func onLightsEcho(_ lights: BoardLightsState)
  func onConfigPayload(_ payload: [UInt8])
  func onMcconfPayload(_ body: [UInt8])
  func onPrintPayload(_ body: [UInt8])
  func onPhaseChanged(_ phase: BoardPhase)
  func onConnectTimeout(stage: BoardPhase, elapsedMs: Int64, timeoutMs: Int64)
  func onBoardReadyTimeout(timeoutMs: Int64)
  func onBoardReady()
  func onTelemetryStale(lastTelemetryAtMs: Int64?)
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardSessionEngine.kt
/// @platform-diff iOS replaces the Board Session in `enterReconnecting`; Android keeps it. iOS adopts a
/// peripheral restored by CoreBluetooth through `adopt`, and has no `disconnecting` phase.
@MainActor
public final class BoardSessionEngine {
  public static let sendRetryDelayMs: Int64 = 120
  public static let odometerFallbackPollMs: Int64 = 2_000
  public static let linkIntegrityBmsTimeoutMs: Int64 = 12_000
  public static let linkIntegrityCheckTimeoutMs: Int64 = 20_000
  public nonisolated static let telemetryStaleMs: Int64 = 4_000
  private static let linkStartPhases: Set<BoardPhase> = [.connecting, .reconnecting, .rescanning]
  private static let handshakePhases: Set<BoardPhase> = [.connecting, .discovering, .subscribing]
  private static let readyFromPhases: Set<BoardPhase> = [.waitingForTelemetry, .stale]
  private static let telemetryPhases = readyFromPhases.union([.connected])
  private static let operationConnect = "connect"
  private static let operationTelemetry = "telemetry"

  private let scheduler: Scheduler
  private weak var listener: BoardSessionEngineListener?
  private let diagnostics: DiagnosticsSink
  private let nowMs: () -> Int64
  private let reassembler = VescPacketReassembler()
  private lazy var pollingLoop = PollingLoop(
    scheduler: scheduler,
    isCurrentSession: { [weak self] in self?.isCurrent($0) ?? false },
    sendPayload: { [weak self] payload, session in self?.sendPayloadWithRetry(payload, session: session) ?? false },
    nowMs: nowMs
  )
  private let handshakeDeadline = GattHandshakeDeadline()
  private lazy var parseFailures = TelemetryParseFailures { [weak self] message, extra in
    self?.record("telemetry_parse_failed", operation: Self.operationTelemetry, message: message, extra: extra)
  }
  private var transport: SessionTransport?
  private var fallbackTotalOdometerM: Double?
  private var lastOdometerFallbackPollAtMs: Int64 = 0
  private var connectTimeout: Cancellable?
  private var boardReadyTimeout: Cancellable?
  private var staleWatchdog: Cancellable?

  public private(set) var session: BoardSession?
  public private(set) var spec: BoardSessionSpec?
  public private(set) var sessionSequence: Int64 = 0
  public private(set) var linkIntegrity: LinkIntegrity = .unknown
  public private(set) var lastSentCommand: Int?
  public private(set) var lastReceivedCommand: Int?
  public private(set) var phase: BoardPhase = .idle
  public private(set) var lastTelemetryAtMs: Int64?
  public private(set) var linkAttempt = 0

  public var totalOdometerFallbackM: Double? { fallbackTotalOdometerM }
  public var isPolling: Bool { pollingLoop.isActive }
  public var firmwareCommandsTrusted: Bool { phase == .connected && linkIntegrity == .trusted }

  public init(
    scheduler: Scheduler,
    listener: BoardSessionEngineListener,
    diagnostics: @escaping DiagnosticsSink,
    nowMs: @escaping () -> Int64
  ) {
    self.scheduler = scheduler
    self.listener = listener
    self.diagnostics = diagnostics
    self.nowMs = nowMs
  }

  public func isCurrent(_ session: BoardSession) -> Bool {
    session.isActive && session === self.session
  }

  public func isTelemetryStale(nowMs: Int64? = nil) -> Bool {
    guard let last = lastTelemetryAtMs else { return true }
    return (nowMs ?? self.nowMs()) - last >= Self.telemetryStaleMs
  }

  @discardableResult
  public func beginSession(spec: BoardSessionSpec, transport: SessionTransport) -> BoardSession {
    endSession()
    self.spec = spec
    self.transport = transport
    let next = BoardSession(id: sessionSequence)
    session = next
    linkIntegrity = next.startLinkIntegrityCheck()
    handshakeDeadline.reset()
    linkAttempt = 0
    phase = .connecting
    return next
  }

  public func endSession() {
    parseFailures.flush(reason: "stop")
    cancelLinkTimers()
    pollingLoop.stop()
    session?.invalidate()
    session = nil
    spec = nil
    transport = nil
    reassembler.reset()
    fallbackTotalOdometerM = nil
    lastOdometerFallbackPollAtMs = 0
    lastTelemetryAtMs = nil
    linkIntegrity = .unknown
    lastSentCommand = nil
    lastReceivedCommand = nil
    phase = .idle
    sessionSequence += 1
  }

  public func connect(deviceId: String) {
    guard let transport, spec != nil else { return }
    adopt()
    transport.connect(deviceId: deviceId)
    record("ble_connect_started", operation: Self.operationConnect, message: "BLE connect started")
  }

  public func adopt() {
    guard let spec else { return }
    cancelLinkTimers()
    armConnectTimeout(timeoutMs: spec.connectTimeoutMs)
    transition(.connecting)
  }

  @discardableResult
  public func onTransportConnected() -> Bool {
    guard session != nil, Self.linkStartPhases.contains(phase) else { return false }
    record("gatt_connected", operation: Self.operationConnect, message: "GATT connected")
    armConnectTimeout(timeoutMs: handshakeDeadline.timeoutMs)
    transition(.discovering)
    return true
  }

  @discardableResult
  public func onTransportSubscribing() -> Bool {
    guard session != nil, phase == .connecting || phase == .discovering else { return false }
    record("gatt_subscribing", operation: Self.operationConnect, message: "GATT subscribing")
    transition(.subscribing)
    return true
  }

  @discardableResult
  public func onTransportReady() -> Bool {
    guard session != nil, Self.handshakePhases.contains(phase) else { return false }
    record("gatt_ready", operation: Self.operationConnect, message: "GATT ready")
    cancelConnectTimeout()
    transition(.waitingForTelemetry)
    return true
  }

  public func onLinkDropped() {
    cancelLinkTimers()
  }

  public func enterReconnecting() {
    guard let previous = session else { return }
    parseFailures.flush(reason: "reconnect")
    cancelLinkTimers()
    previous.invalidate()
    pollingLoop.stop()
    reassembler.reset()
    sessionSequence += 1
    session = BoardSession(id: sessionSequence)
    lastTelemetryAtMs = nil
    linkAttempt += 1
    transition(.reconnecting)
    restartLinkIntegrityCheck()
  }

  public func setRescanning(_ active: Bool) {
    if active && phase == .reconnecting {
      transition(.rescanning)
    } else if !active && phase == .rescanning {
      transition(.reconnecting)
    }
  }

  public func fail() {
    cancelLinkTimers()
    transition(.error)
  }

  public func markOutdatedIfIncomplete() {
    guard let session, let spec else { return }
    updateLinkIntegrity(session.markOutdatedIfIncomplete(expected: spec.linkIdentity))
  }

  private func restartLinkIntegrityCheck() {
    guard let session, let spec else { return }
    updateLinkIntegrity(session.restartLinkIntegrityCheck(expected: spec.linkIdentity, previous: linkIntegrity))
  }

  @discardableResult
  public func startPolling(pollIntervalMs: Int64) -> Bool {
    guard let session, let spec else { return false }
    guard let boardTransport = spec.transport else {
      record(
        "telemetry_polling_unavailable",
        operation: Self.operationTelemetry,
        message: "Telemetry polling unavailable: Board Link has no detected transport"
      )
      return false
    }
    pollingLoop.start(
      session: session,
      transport: boardTransport,
      hasBms: spec.hasBms,
      pollIntervalMs: pollIntervalMs
    )
    let pollingMode: String
    switch boardTransport {
    case .can: pollingMode = "can"
    case .direct: pollingMode = "direct"
    }
    record(
      "telemetry_polling_started",
      operation: Self.operationTelemetry,
      message: "Telemetry polling started",
      extra: ["polling_mode": pollingMode, "poll_interval_ms": pollIntervalMs]
    )
    armStaleWatchdog(session: session)
    if phase == .waitingForTelemetry { armBoardReadyTimeout(session: session) }
    return true
  }

  public func stopPolling() {
    pollingLoop.stop()
    cancelStaleWatchdog()
  }

  public func setPollIntervalMs(_ intervalMs: Int64) {
    pollingLoop.setPollIntervalMs(intervalMs)
  }

  @discardableResult
  public func sendPayload(_ payload: [UInt8], tag: String? = nil) -> Bool {
    lastSentCommand = payload.first.map(Int.init)
    return transport?.sendPayload(payload, tag: tag) ?? false
  }

  @discardableResult
  public func sendPayloadWithRetry(_ payload: [UInt8], session: BoardSession?) -> Bool {
    if let session, !isCurrent(session) { return false }
    let sent = sendPayload(payload)
    if !sent, let session {
      scheduler.postDelayedForSession(
        session,
        delayMs: Self.sendRetryDelayMs,
        isCurrent: { [weak self] in self?.isCurrent($0) ?? false }
      ) { [weak self] _ in
        self?.sendPayload(payload)
      }
    }
    return sent
  }

  public func onTransportBytes(_ chunk: [UInt8]) {
    guard let session, isCurrent(session) else { return }
    listener?.onRxChunk(chunk)
    for payload in reassembler.feed(chunk) {
      guard isCurrent(session) else { return }
      handlePayload(payload, session: session)
    }
  }

  private func handlePayload(_ payload: [UInt8], session: BoardSession) {
    guard let command = payload.first.map(Int.init) else { return }
    lastReceivedCommand = command
    if command == COMM_FORWARD_CAN {
      guard payload.count >= 3 else { return }
      handleCanForward(payload, command: Int(payload[2]))
      return
    }
    switch command {
    case COMM_FW_VERSION: handleFirmwareVersion(payload)
    case COMM_BMS_GET_VALUES: handleBms(payload)
    case COMM_GET_VALUES_SETUP_SELECTIVE: handleOdometer(payload)
    case COMM_GET_CUSTOM_CONFIG_XML, COMM_GET_CUSTOM_CONFIG, COMM_SET_CUSTOM_CONFIG: listener?.onConfigPayload(payload)
    case COMM_GET_MCCONF: listener?.onMcconfPayload(Array(payload[1...]))
    case COMM_PRINT where payload.count >= 2: listener?.onPrintPayload(Array(payload[1...]))
    case COMM_CUSTOM_APP_DATA: handleCustomAppData(payload, session: session, infoOffset: 1)
    default: break
    }
  }

  private func handleCanForward(_ payload: [UInt8], command: Int) {
    switch command {
    case COMM_BMS_GET_VALUES: handleBms(Array(payload[2...]))
    case COMM_GET_VALUES_SETUP_SELECTIVE: handleOdometer(Array(payload[2...]))
    case COMM_FW_VERSION: handleFirmwareVersion(Array(payload[2...]))
    case COMM_GET_CUSTOM_CONFIG_XML, COMM_GET_CUSTOM_CONFIG, COMM_SET_CUSTOM_CONFIG: listener?.onConfigPayload(payload)
    case COMM_GET_MCCONF where payload.count >= 4: listener?.onMcconfPayload(Array(payload[3...]))
    case COMM_PRINT where payload.count >= 4: listener?.onPrintPayload(Array(payload[3...]))
    case COMM_CUSTOM_APP_DATA: handleCustomAppData(payload, session: nil, infoOffset: 3)
    default: break
    }
  }

  private func handleCustomAppData(_ payload: [UInt8], session: BoardSession?, infoOffset: Int) {
    if payload.count >= infoOffset + 2,
       Int(payload[infoOffset]) == REFLOAT_MAGIC,
       Int(payload[infoOffset + 1]) == REFLOAT_GET_INFO {
      observeRefloatInfo(payload)
      listener?.onConfigPayload(payload)
      return
    }
    if let lights = parseLightsControlResponse(payload, transport: spec?.transport) {
      listener?.onLightsEcho(lights)
      return
    }
    if let session { handleTelemetry(payload, session: session) }
  }

  private func handleTelemetry(_ payload: [UInt8], session: BoardSession) {
    guard Self.telemetryPhases.contains(phase) else { return }
    let now = nowMs()
    guard let parsed = parseRefloatGetAllData(
      payload: payload,
      avgLatency: pollingLoop.latency(at: now),
      packetAt: now,
      pullRateHz: pollingLoop.measuredRateHz()
    ) else {
      parseFailures.capture(payload)
      listener?.onTelemetryParseFailed(payload)
      return
    }
    pollingLoop.onResponse()
    lastTelemetryAtMs = now
    if pollingLoop.isActive { armStaleWatchdog(session: session) }
    markBoardReady()
    guard isCurrent(session) else { return }
    if parsed.hasFault {
      listener?.onFaultFrame(parsed, session: session)
    } else {
      if parsed.totalOdometer == nil { pollOdometerFallbackIfNeeded(session: session, now: now) }
      let frame = parsed.totalOdometer == nil ? parsed.replacingTotalOdometer(fallbackTotalOdometerM) : parsed
      listener?.onTelemetry(frame, session: session)
    }
    startLinkIntegrityProbe(session: session)
  }

  private func pollOdometerFallbackIfNeeded(session: BoardSession, now: Int64) {
    guard now - lastOdometerFallbackPollAtMs >= Self.odometerFallbackPollMs, let boardTransport = spec?.transport else { return }
    lastOdometerFallbackPollAtMs = now
    sendPayloadWithRetry(buildOdometerSetupSelectiveCommand(transport: boardTransport), session: session)
  }

  private func handleOdometer(_ payload: [UInt8]) {
    guard let meters = parseSetupSelectiveOdometer(payload) else { return }
    fallbackTotalOdometerM = meters
    listener?.onOdometer(meters)
  }

  private func handleFirmwareVersion(_ payload: [UInt8]) {
    guard let firmware = parseFwVersion(payload: payload) else { return }
    listener?.onFirmwareVersion(firmware)
    if let controllerId = parseFwControllerId(payload: payload) {
      listener?.onControllerId(controllerId)
    }
    guard let session, let spec else { return }
    updateLinkIntegrity(session.observeFirmware(expected: spec.linkIdentity, firmware: firmware))
  }

  private func handleBms(_ payload: [UInt8]) {
    guard let bms = parseBmsValues(payload, packetAt: nowMs()) else { return }
    if let session, let spec { updateLinkIntegrity(session.observeBms(expected: spec.linkIdentity)) }
    listener?.onBms(bms)
  }

  private func observeRefloatInfo(_ payload: [UInt8]) {
    guard let session, let spec else { return }
    switch RefloatConfigProtocol.parseGetInfoResponse(payload, transport: spec.transport) {
    case .success(let info):
      updateLinkIntegrity(session.observeRefloat(expected: spec.linkIdentity, refloatVersion: info.version))
    case .failure:
      return
    }
  }

  private func startLinkIntegrityProbe(session: BoardSession) {
    guard isCurrent(session), session.linkIntegrity == .checking,
          let spec, let boardTransport = spec.transport,
          session.claimLinkIntegrityProbe() else { return }
    let checkId = session.linkIntegrityCheckId
    sendPayloadWithRetry(boardTransport.frame([UInt8(COMM_FW_VERSION)]), session: session)
    sendPayloadWithRetry(RefloatConfigProtocol.buildGetInfo(transport: boardTransport), session: session)
    if spec.hasBms {
      scheduler.postDelayedForSession(
        session,
        delayMs: Self.linkIntegrityBmsTimeoutMs,
        isCurrent: { [weak self] in self?.isCurrent($0) ?? false }
      ) { [weak self] session in
        guard session.linkIntegrityCheckId == checkId else { return }
        self?.updateLinkIntegrity(session.markBmsMissing(expected: spec.linkIdentity))
      }
    }
    scheduler.postDelayedForSession(
      session,
      delayMs: Self.linkIntegrityCheckTimeoutMs,
      isCurrent: { [weak self] in self?.isCurrent($0) ?? false }
    ) { [weak self] session in
      guard session.linkIntegrityCheckId == checkId else { return }
      self?.updateLinkIntegrity(session.markCheckTimedOut())
    }
  }

  private func markBoardReady() {
    guard Self.readyFromPhases.contains(phase) else { return }
    cancelBoardReadyTimeout()
    handshakeDeadline.reset()
    linkAttempt = 0
    transition(.connected) { listener in
      self.record("board_ready", operation: Self.operationConnect, message: "Board telemetry received")
      listener.onBoardReady()
    }
  }

  private func armConnectTimeout(timeoutMs: Int64) {
    guard let session else { return }
    cancelConnectTimeout()
    let startedAtMs = nowMs()
    connectTimeout = scheduler.postDelayedForSession(session, delayMs: timeoutMs, isCurrent: isCurrentSession) { [weak self] _ in
      guard let self else { return }
      self.connectTimeout = nil
      let stage = self.phase
      guard Self.handshakePhases.contains(stage) else { return }
      if stage != .connecting { self.handshakeDeadline.timedOut() }
      let elapsedMs = self.nowMs() - startedAtMs
      self.record(
        "connect_phase_timeout",
        operation: Self.operationConnect,
        message: "BLE connect phase timed out",
        extra: [
          "connect_phase": stage == .connecting ? "gatt_connect" : "gatt_ready",
          "elapsed_ms": elapsedMs,
          "timeout_ms": timeoutMs,
        ]
      )
      self.listener?.onConnectTimeout(stage: stage, elapsedMs: elapsedMs, timeoutMs: timeoutMs)
    }
  }

  private func armBoardReadyTimeout(session: BoardSession) {
    cancelBoardReadyTimeout()
    let timeoutMs = ReconnectPolicy.boardReadyTimeoutMs(attempt: linkAttempt)
    boardReadyTimeout = scheduler.postDelayedForSession(session, delayMs: timeoutMs, isCurrent: isCurrentSession) { [weak self] _ in
      guard let self else { return }
      self.boardReadyTimeout = nil
      guard self.phase == .waitingForTelemetry, self.lastTelemetryAtMs == nil else { return }
      self.record(
        "board_ready_timeout",
        operation: Self.operationConnect,
        message: "Board telemetry unavailable before ready timeout",
        extra: ["timeout_ms": timeoutMs]
      )
      self.listener?.onBoardReadyTimeout(timeoutMs: timeoutMs)
    }
  }

  private func armStaleWatchdog(session: BoardSession) {
    cancelStaleWatchdog()
    let armedAtMs = lastTelemetryAtMs
    staleWatchdog = scheduler.postDelayedForSession(session, delayMs: Self.telemetryStaleMs, isCurrent: isCurrentSession) { [weak self] _ in
      guard let self else { return }
      self.staleWatchdog = nil
      let last = self.lastTelemetryAtMs
      let stillStale = last == armedAtMs || self.isTelemetryStale()
      guard self.phase == .connected, stillStale else { return }
      self.transition(.stale)
      self.record(
        "telemetry_stale",
        operation: Self.operationTelemetry,
        message: "Telemetry stale",
        extra: ["timeout_ms": Self.telemetryStaleMs, "last_telemetry_timestamp": last]
      )
      self.listener?.onTelemetryStale(lastTelemetryAtMs: last)
    }
  }

  private var isCurrentSession: (BoardSession) -> Bool {
    { [weak self] in self?.isCurrent($0) ?? false }
  }

  private func cancelLinkTimers() {
    cancelConnectTimeout()
    cancelBoardReadyTimeout()
    cancelStaleWatchdog()
  }

  private func cancelConnectTimeout() {
    connectTimeout?.cancel()
    connectTimeout = nil
  }

  private func cancelBoardReadyTimeout() {
    boardReadyTimeout?.cancel()
    boardReadyTimeout = nil
  }

  private func cancelStaleWatchdog() {
    staleWatchdog?.cancel()
    staleWatchdog = nil
  }

  private func transition(_ next: BoardPhase, announce: (BoardSessionEngineListener) -> Void = { _ in }) {
    guard phase != next else { return }
    phase = next
    if let listener { announce(listener) }
    if phase == next { listener?.onPhaseChanged(next) }
  }

  private func record(_ eventName: String, operation: String, message: String, extra: [String: Any?] = [:]) {
    var properties: [String: Any?] = ["operation": operation, "message": message]
    properties.merge(extra) { _, new in new }
    diagnostics(eventName, properties)
  }

  private func updateLinkIntegrity(_ next: LinkIntegrity) {
    guard next != linkIntegrity else { return }
    linkIntegrity = next
    listener?.onLinkIntegrityChanged(next)
  }
}

extension RefloatTelemetry {
  func replacingTotalOdometer(_ totalOdometer: Double?) -> RefloatTelemetry {
    guard let totalOdometer else { return self }
    return RefloatTelemetry(
      hasFault: hasFault,
      faultCode: faultCode,
      pitch: pitch,
      roll: roll,
      balancePitch: balancePitch,
      balanceCurrent: balanceCurrent,
      speed: speed,
      batteryVoltage: batteryVoltage,
      motorCurrent: motorCurrent,
      batteryCurrent: batteryCurrent,
      erpm: erpm,
      dutyCycle: dutyCycle,
      state: state,
      switchState: switchState,
      adc1: adc1,
      adc2: adc2,
      odometer: odometer,
      totalOdometer: totalOdometer,
      tempMosfet: tempMosfet,
      tempMotor: tempMotor,
      avgLatency: avgLatency,
      pullRateHz: pullRateHz,
      lastPacketAt: lastPacketAt
    )
  }
}
