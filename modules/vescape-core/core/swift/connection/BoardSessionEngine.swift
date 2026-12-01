import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardSessionEngine.kt `BoardSessionSpec`
public struct BoardSessionSpec {
  public let transport: BoardTransport?
  public let hasBms: Bool
  public let linkIdentity: LinkIdentity

  public init(transport: BoardTransport?, hasBms: Bool, linkIdentity: LinkIdentity) {
    self.transport = transport
    self.hasBms = hasBms
    self.linkIdentity = linkIdentity
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardSessionEngine.kt `BoardSessionEngineListener`
public protocol BoardSessionEngineListener: AnyObject {
  func onRxChunk(_ chunk: [UInt8])
  func onTelemetry(_ frame: RefloatTelemetry, session: BoardSession)
  func onFaultFrame(_ frame: RefloatTelemetry, session: BoardSession)
  func onTelemetryParseFailed(_ payload: [UInt8])
  func onBms(_ bms: BmsTelemetry)
  func onFirmwareVersion(_ version: String)
  func onOdometer(_ meters: Double)
  func onLinkIntegrityChanged(_ integrity: LinkIntegrity)
  func onLightsEcho(_ lights: BoardLightsState)
  func onConfigPayload(_ payload: [UInt8])
  func onMcconfPayload(_ body: [UInt8])
  func onPrintPayload(_ body: [UInt8])
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardSessionEngine.kt
/// @platform-diff iOS replaces the Board Session on reconnect through `renewSession`; Android keeps it and calls `resetLink`.
/// TODO(iOS parity): mark the core session types `@MainActor` once `BoardSessionController` is main-actor isolated (#737).
public final class BoardSessionEngine {
  public static let sendRetryDelayMs: Int64 = 120
  public static let odometerFallbackPollMs: Int64 = 2_000
  public static let linkIntegrityBmsTimeoutMs: Int64 = 12_000
  public static let linkIntegrityCheckTimeoutMs: Int64 = 20_000

  private let scheduler: Scheduler
  private weak var listener: BoardSessionEngineListener?
  private let nowMs: () -> Int64
  private let reassembler = VescPacketReassembler()
  private lazy var pollingLoop = PollingLoop(
    scheduler: scheduler,
    isCurrentSession: { [weak self] in self?.isCurrent($0) ?? false },
    sendPayload: { [weak self] payload, session in self?.sendPayloadWithRetry(payload, session: session) ?? false },
    nowMs: nowMs
  )
  private var transport: SessionTransport?
  private var fallbackTotalOdometerM: Double?
  private var lastOdometerFallbackPollAtMs: Int64 = 0

  public private(set) var session: BoardSession?
  public private(set) var spec: BoardSessionSpec?
  public private(set) var sessionSequence: Int64 = 0
  public var halted = false
  public private(set) var linkIntegrity: LinkIntegrity = .unknown
  public private(set) var lastSentCommand: Int?
  public private(set) var lastReceivedCommand: Int?

  public var totalOdometerFallbackM: Double? { fallbackTotalOdometerM }
  public var isPolling: Bool { pollingLoop.isActive }
  public var measuredPollRateHz: Double? { pollingLoop.measuredRateHz() }

  public init(scheduler: Scheduler, listener: BoardSessionEngineListener, nowMs: @escaping () -> Int64) {
    self.scheduler = scheduler
    self.listener = listener
    self.nowMs = nowMs
  }

  public func isCurrent(_ session: BoardSession) -> Bool {
    session.isActive && session === self.session && !halted
  }

  @discardableResult
  public func beginSession(spec: BoardSessionSpec, transport: SessionTransport) -> BoardSession {
    endSession()
    self.spec = spec
    self.transport = transport
    let next = BoardSession(id: sessionSequence)
    session = next
    linkIntegrity = next.startLinkIntegrityCheck(expected: spec.linkIdentity)
    return next
  }

  @discardableResult
  public func renewSession() -> BoardSession? {
    guard let previous = session else { return nil }
    previous.invalidate()
    pollingLoop.stop()
    reassembler.reset()
    sessionSequence += 1
    let next = BoardSession(id: sessionSequence)
    session = next
    return next
  }

  public func endSession() {
    pollingLoop.stop()
    session?.invalidate()
    session = nil
    spec = nil
    transport = nil
    reassembler.reset()
    fallbackTotalOdometerM = nil
    lastOdometerFallbackPollAtMs = 0
    sessionSequence += 1
  }

  public func markOutdatedIfIncomplete() {
    guard let session, let spec else { return }
    updateLinkIntegrity(session.markOutdatedIfIncomplete(expected: spec.linkIdentity))
  }

  public func restartLinkIntegrityCheck() {
    guard let session, let spec else { return }
    updateLinkIntegrity(session.restartLinkIntegrityCheck(expected: spec.linkIdentity, previous: linkIntegrity))
  }

  @discardableResult
  public func startPolling(pollIntervalMs: Int) -> Bool {
    guard let session, let spec, let boardTransport = spec.transport else { return false }
    pollingLoop.start(
      session: session,
      pollPayload: boardTransport.frame([UInt8(COMM_CUSTOM_APP_DATA), UInt8(REFLOAT_MAGIC), UInt8(REFLOAT_GET_ALLDATA), 3]),
      bmsPayload: spec.hasBms ? boardTransport.frame([UInt8(COMM_BMS_GET_VALUES)]) : nil,
      pollIntervalMs: pollIntervalMs
    )
    return true
  }

  public func stopPolling() {
    pollingLoop.stop()
  }

  public func setPollIntervalMs(_ intervalMs: Int) {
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
    let now = nowMs()
    guard let parsed = parseRefloatGetAllData(
      payload: payload,
      avgLatency: pollingLoop.latency(at: now),
      packetAt: now,
      pullRateHz: pollingLoop.measuredRateHz()
    ) else {
      listener?.onTelemetryParseFailed(payload)
      return
    }
    pollingLoop.onResponse()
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
