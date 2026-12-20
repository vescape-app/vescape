import Foundation
import VescapeCore

private struct PendingConfigRead {
  let onSuccess: ([String: Any?]) -> Void
  let onError: (String, String) -> Void
}

private struct PendingConfigWrite {
  let onSuccess: ([String: Any?]) -> Void
  let onError: (String, String) -> Void
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/config/ConfigRWController.kt `ConfigConnectionSnapshot`
internal struct ConfigConnectionSnapshot {
  let phase: BoardPhase
  let appBoardId: String?
  let transport: BoardTransport?
  let fwVersion: String?
  let refloatVersion: String?
  let refloatBaseVersion: String?
  let linkIntegrity: LinkIntegrity
  let boardConfigValues: BoardConfigValues?
  let rideState: BoardRideState?
  let isSessionActive: Bool

  init(
    phase: BoardPhase,
    appBoardId: String?,
    transport: BoardTransport?,
    fwVersion: String?,
    refloatVersion: String?,
    refloatBaseVersion: String?,
    linkIntegrity: LinkIntegrity,
    boardConfigValues: BoardConfigValues? = nil,
    rideState: BoardRideState? = nil,
    isSessionActive: Bool? = nil
  ) {
    self.phase = phase
    self.appBoardId = appBoardId
    self.transport = transport
    self.fwVersion = fwVersion
    self.refloatVersion = refloatVersion
    self.refloatBaseVersion = refloatBaseVersion
    self.linkIntegrity = linkIntegrity
    self.boardConfigValues = boardConfigValues
    self.rideState = rideState
    self.isSessionActive = isSessionActive ?? (phase == .connected && appBoardId != nil && !appBoardId!.isEmpty)
  }

  var connected: Bool { isSessionActive }
  var trusted: Bool { linkIntegrity == .trusted }
  var canIdOrNull: Int? { transport?.canId }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/config/ConfigRWController.kt `ConfigRWControllerPort`
internal protocol ConfigRWControllerPort: AnyObject {
  func connection() -> ConfigConnectionSnapshot
  func isPollingActive() -> Bool
  func stopPolling()
  func startPolling()
  func sendPayload(_ payload: [UInt8], tag: String?) -> Bool
  func cancelQueuedPayloads(tag: String)
  func captureDiagnostic(_ name: String, properties: [String: Any?])
  func loadProfile(_ profileId: String) throws -> [String: Any?]?
  func onBoardConfigValues(
    _ values: BoardConfigValues,
    origin: BoardConfigOperationOrigin,
    onPersisted: (() -> Void)?
  )
  func demoteWriteBase()
}

extension ConfigRWControllerPort {
  func cancelQueuedPayloads(tag: String) {}
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/config/ConfigRWController.kt
internal final class ConfigRWController {
  private let scheduler: Scheduler
  private let port: ConfigRWControllerPort
  private let nowMs: () -> Int64
  private var state: ConfigRWState = .idle
  private var readCallbacks: [PendingConfigRead] = []
  private var writeCallbacks: PendingConfigWrite?
  private var activeSetFrameTag: String?
  private var timeoutHandle: Cancellable?
  private var cachedSchema: CachedRefloatSchema?

  init(
    scheduler: Scheduler = MainQueueScheduler(),
    port: ConfigRWControllerPort,
    nowMs: @escaping () -> Int64 = wallNowMs
  ) {
    self.scheduler = scheduler
    self.port = port
    self.nowMs = nowMs
  }

  var isInFlight: Bool {
    if case .idle = state { return false }
    return true
  }

  var isWriteInFlight: Bool {
    switch state {
    case .writeCollectingXml, .writeAwaitingConfig, .writeAwaitingIdle, .writeAwaitingSetAck, .writeVerifying:
      return true
    default:
      return false
    }
  }

  private var isReadInFlight: Bool {
    switch state {
    case .readCollectingXml, .readAwaitingConfig: return true
    default: return false
    }
  }

  func consumeRead(
    onSuccess: @escaping ([String: Any?]) -> Void,
    onError: @escaping (String, String) -> Void
  ) {
    if isInFlight {
      guard isReadInFlight else {
        onError(RefloatConfigErrorCode.CONFIG_REQUEST_IN_FLIGHT.rawValue, "Config operation already in flight")
        return
      }
      readCallbacks.append(PendingConfigRead(onSuccess: onSuccess, onError: onError))
      return
    }
    let connection = port.connection()
    guard connection.connected else {
      onError(
        RefloatConfigErrorCode.BOARD_NOT_CONNECTED.rawValue,
        "Board must be connected before reading Refloat config"
      )
      return
    }
    guard connection.trusted else {
      onError(
        RefloatConfigErrorCode.LINK_NOT_TRUSTED.rawValue,
        "Trusted board link required before reading Refloat config"
      )
      return
    }
    guard let transport = connection.transport else {
      onError(RefloatConfigErrorCode.CAN_ID_UNAVAILABLE.rawValue, "Cannot read Refloat config before CAN id discovery")
      return
    }
    let wasPolling = port.isPollingActive()
    port.stopPolling()
    readCallbacks = [PendingConfigRead(onSuccess: onSuccess, onError: onError)]
    dispatch(
      .startRead(
        opId: UUID().uuidString.lowercased(),
        canId: connection.canIdOrNull,
        transport: transport,
        wasPolling: wasPolling,
        appBoardId: connection.appBoardId,
        fwVersion: connection.fwVersion,
        refloatBaseVersion: connection.refloatBaseVersion,
        cachedSchema: cachedSchema,
        fallbackRefloatVersion: connection.refloatVersion
      )
    )
  }

  func consumeChangeset(
    boardId: String,
    changes: [String: Any],
    source: BoardConfigRevisionSource = .app,
    expectedSchemaHash: String? = nil,
    onSuccess: @escaping ([String: Any?]) -> Void,
    onError: @escaping (String, String) -> Void
  ) {
    if isInFlight {
      onError(RefloatConfigErrorCode.CONFIG_REQUEST_IN_FLIGHT.rawValue, "Config operation already in flight")
      return
    }
    let connection = port.connection()
    guard connection.connected, let connectedBoardId = connection.appBoardId, !connectedBoardId.isEmpty else {
      onError(RefloatConfigErrorCode.BOARD_NOT_CONNECTED.rawValue, "Board must be connected before pushing config")
      return
    }
    guard connection.trusted else {
      onError(
        RefloatConfigErrorCode.LINK_NOT_TRUSTED.rawValue,
        "Trusted board link required before pushing config"
      )
      return
    }
    let startedAtMs = nowMs()
    if let reason = idleBlockReason(connection, startedAtMs) {
      onError(RefloatConfigErrorCode.BOARD_NOT_IDLE.rawValue, reason)
      return
    }
    guard connectedBoardId == boardId else {
      onError(RefloatConfigErrorCode.BOARD_NOT_CONNECTED.rawValue, "Requested board is not the connected board")
      return
    }
    startWriteOperation(
      intent: .changeset(changes: changes, source: source, expectedSchemaHash: expectedSchemaHash),
      connection: connection,
      connectedBoardId: connectedBoardId,
      startedAtMs: startedAtMs,
      onSuccess: onSuccess,
      onError: onError
    )
  }

  func consumeWrite(
    profileId: String,
    onSuccess: @escaping ([String: Any?]) -> Void,
    onError: @escaping (String, String) -> Void
  ) {
    if isInFlight {
      onError(RefloatConfigErrorCode.CONFIG_REQUEST_IN_FLIGHT.rawValue, "Config operation already in flight")
      return
    }
    let connection = port.connection()
    guard connection.connected, let connectedBoardId = connection.appBoardId, !connectedBoardId.isEmpty else {
      onError(RefloatConfigErrorCode.BOARD_NOT_CONNECTED.rawValue, "Board must be connected before pushing config")
      return
    }
    guard connection.trusted else {
      onError(
        RefloatConfigErrorCode.LINK_NOT_TRUSTED.rawValue,
        "Trusted board link required before pushing config"
      )
      return
    }
    let startedAtMs = nowMs()
    if let reason = idleBlockReason(connection, startedAtMs) {
      onError(RefloatConfigErrorCode.BOARD_NOT_IDLE.rawValue, reason)
      return
    }
    let loadedProfile: [String: Any?]?
    do {
      loadedProfile = try port.loadProfile(profileId)
    } catch {
      onError(RefloatConfigErrorCode.CONFIG_READ_FAILED.rawValue, "Tune profile could not be loaded")
      return
    }
    guard let profile = loadedProfile else {
      onError(RefloatConfigErrorCode.PROFILE_NOT_FOUND.rawValue, "Tune profile not found: \(profileId)")
      return
    }
    let profileBoardId = (profile["boardId"] ?? nil) as? String
    if profileBoardId == nil || profileBoardId!.isEmpty || profileBoardId != connectedBoardId {
      onError(RefloatConfigErrorCode.PROFILE_BOARD_MISMATCH.rawValue, "Tune profile does not belong to the connected board")
      return
    }
    let profileRefloatBaseVersion = TuneProfileStore.validRefloatBaseVersion((profile["refloatBaseVersion"] ?? nil) as? String)
    if profileRefloatBaseVersion == nil || profileRefloatBaseVersion!.isEmpty
      || profileRefloatBaseVersion != TuneProfileStore.validRefloatBaseVersion(connection.refloatBaseVersion)
    {
      onError(
        RefloatConfigErrorCode.PROFILE_BOARD_MISMATCH.rawValue,
        "Tune profile does not match the connected board Refloat Tune Compatibility"
      )
      return
    }
    let storedFields = ((profile["fields"] ?? nil) as? [String: Any]) ?? [:]
    startWriteOperation(
      intent: .profile(profileId: profileId, fields: storedFields),
      connection: connection,
      connectedBoardId: connectedBoardId,
      startedAtMs: startedAtMs,
      onSuccess: onSuccess,
      onError: onError
    )
  }

  private func startWriteOperation(
    intent: ConfigWriteIntent,
    connection: ConfigConnectionSnapshot,
    connectedBoardId: String,
    startedAtMs: Int64,
    onSuccess: @escaping ([String: Any?]) -> Void,
    onError: @escaping (String, String) -> Void
  ) {
    guard let transport = connection.transport else {
      onError(RefloatConfigErrorCode.CAN_ID_UNAVAILABLE.rawValue, "Cannot push config before CAN id discovery")
      return
    }
    let wasPolling = port.isPollingActive()
    port.stopPolling()
    writeCallbacks = PendingConfigWrite(onSuccess: onSuccess, onError: onError)
    dispatch(
      .startWrite(
        opId: UUID().uuidString.lowercased(),
        canId: connection.canIdOrNull,
        transport: transport,
        wasPolling: wasPolling,
        intent: intent,
        appBoardId: connectedBoardId,
        fwVersion: connection.fwVersion,
        refloatBaseVersion: connection.refloatBaseVersion,
        refloatVersion: connection.refloatVersion,
        writeBase: connection.boardConfigValues?.writeBase,
        startedAtMs: startedAtMs
      )
    )
  }

  func onPayload(_ payload: [UInt8], capturedAtMs: Int64? = nil) -> Bool {
    guard let transport = ConfigRWFsm.transportOf(state) else { return false }
    guard RefloatConfigProtocol.matchesTransport(payload, transport: transport) else { return false }
    guard let cmd = payloadCommand(payload) else { return false }
    switch cmd {
    case COMM_CUSTOM_APP_DATA:
      if case .success = RefloatConfigProtocol.parseGetInfoResponse(payload, transport: transport) {
        dispatch(.infoPayloadReceived(payload))
        return true
      }
      return false
    case COMM_GET_CUSTOM_CONFIG_XML:
      dispatch(.xmlPayloadReceived(payload))
      return true
    case COMM_GET_CUSTOM_CONFIG:
      dispatch(.configBytesPayloadReceived(payload: payload, capturedAtMs: capturedAtMs ?? nowMs()))
      return true
    case COMM_SET_CUSTOM_CONFIG:
      dispatch(.setConfigResponseReceived(payload))
      return true
    default:
      return false
    }
  }

  func onRideState(_ rideState: BoardRideState) {
    if case .writeAwaitingIdle = state {
      dispatch(.rideStateReceived(rideState: rideState, nowMs: nowMs()))
    }
  }

  func onSessionTerminated(_ message: String) {
    cancelQueuedSetFrames()
    if isInFlight { dispatch(.sessionTerminated(message)) }
  }

  private func payloadCommand(_ payload: [UInt8]) -> Int? {
    guard let first = payload.first else { return nil }
    if Int(first) == COMM_FORWARD_CAN, payload.count >= 3 { return Int(payload[2]) }
    return Int(first)
  }

  private func dispatch(_ event: ConfigRWEvent) {
    let (next, effects) = ConfigRWFsm.apply(state: state, event: event)
    state = next
    for effect in effects {
      if !interpret(effect) { return }
    }
  }

  private func interpret(_ effect: ConfigRWEffect) -> Bool {
    switch effect {
    case let .sendFrame(payload, requiresIdleBoard, minRideStateAtMs, frameTag):
      if requiresIdleBoard {
        let connection = port.connection()
        if !connection.connected {
          dispatch(
            .setConfigBlocked(
              message: "Board must be connected before pushing config",
              code: .BOARD_NOT_CONNECTED
            )
          )
          return false
        }
        if !connection.trusted {
          dispatch(
            .setConfigBlocked(
              message: "Trusted board link required before pushing config",
              code: .LINK_NOT_TRUSTED
            )
          )
          return false
        }
        if let reason = idleBlockReason(connection, nowMs(), minRideStateAtMs: minRideStateAtMs) {
          dispatch(.setConfigBlocked(message: reason, code: .BOARD_NOT_IDLE))
          return false
        }
      }
      if let frameTag { activeSetFrameTag = frameTag }
      if !port.sendPayload(payload, tag: frameTag) {
        dispatch(.gattWriteFailed("Board GATT is not writable"))
        return false
      }
    case let .scheduleTimeout(code, timeoutMs):
      timeoutHandle?.cancel()
      timeoutHandle = scheduler.postDelayed(timeoutMs) { [weak self] in
        guard let self else { return }
        self.timeoutHandle = nil
        self.dispatch(.timeout(code))
      }
    case .cancelTimeout:
      timeoutHandle?.cancel()
      timeoutHandle = nil
    case .demoteWriteBase:
      port.demoteWriteBase()
    case let .emitBoardConfigValues(boardConfigValues, origin):
      port.onBoardConfigValues(boardConfigValues, origin: origin, onPersisted: nil)
    case let .emitReadComplete(boardConfigValues, resumePolling, nextCachedSchema):
      completeRead(boardConfigValues: boardConfigValues, resumePolling: resumePolling, nextCachedSchema: nextCachedSchema)
    case let .emitReadFailure(code, message, opId, resumePolling, rawConfig):
      failRead(code: code, message: message, opId: opId, resumePolling: resumePolling, rawConfig: rawConfig)
    case let .emitWriteComplete(boardConfigValues, resumePolling, origin, emitBoardConfigValues):
      completeWrite(
        boardConfigValues: boardConfigValues,
        resumePolling: resumePolling,
        origin: origin,
        emitBoardConfigValues: emitBoardConfigValues
      )
    case let .emitWriteFailure(code, message, opId, resumePolling, phase, rawConfig, demotedWriteBase):
      failWrite(
        code: code,
        message: message,
        opId: opId,
        resumePolling: resumePolling,
        phase: phase,
        rawConfig: rawConfig,
        demotedWriteBase: demotedWriteBase
      )
    case .dumpDebugBytes:
      break
    }
    return true
  }

  private func cancelQueuedSetFrames() {
    guard let tag = activeSetFrameTag else { return }
    activeSetFrameTag = nil
    port.cancelQueuedPayloads(tag: tag)
  }

  private func resumePolling(_ resume: Bool) {
    if resume { port.startPolling() }
  }

  private func completeRead(
    boardConfigValues: BoardConfigValues,
    resumePolling resume: Bool,
    nextCachedSchema: CachedRefloatSchema?
  ) {
    let callbacks = readCallbacks
    readCallbacks = []
    resumePolling(resume)
    if let nextCachedSchema { cachedSchema = nextCachedSchema }
    port.onBoardConfigValues(boardConfigValues, origin: .freshRead, onPersisted: nil)
    let map = boardConfigValues.toBridgeMap()
    for pending in callbacks { pending.onSuccess(map) }
  }

  private func failRead(
    code: RefloatConfigErrorCode,
    message: String,
    opId: String,
    resumePolling resume: Bool,
    rawConfig: [UInt8]?
  ) {
    let callbacks = readCallbacks
    readCallbacks = []
    resumePolling(resume)
    let name = (code == .CONFIG_DECODE_FAILED || code == .UNSUPPORTED_SCHEMA)
      ? "config_decode_failed"
      : "config_read_failed"
    port.captureDiagnostic(
      name,
      properties: [
        "operation_id": opId,
        "message": message,
        "error_code": code.rawValue,
        "firmware": port.connection().fwVersion,
        "raw_config_length": rawConfig?.count,
      ]
    )
    for pending in callbacks { pending.onError(code.rawValue, message) }
  }

  private func completeWrite(
    boardConfigValues: BoardConfigValues,
    resumePolling resume: Bool,
    origin: BoardConfigOperationOrigin,
    emitBoardConfigValues: Bool
  ) {
    cancelQueuedSetFrames()
    let callbacks = writeCallbacks
    writeCallbacks = nil
    resumePolling(resume)
    let map = boardConfigValues.toBridgeMap()
    if emitBoardConfigValues, case .vescapeWrite = origin {
      port.onBoardConfigValues(boardConfigValues, origin: origin) {
        callbacks?.onSuccess(map)
      }
      return
    }
    if emitBoardConfigValues {
      port.onBoardConfigValues(boardConfigValues, origin: origin, onPersisted: nil)
    }
    callbacks?.onSuccess(map)
  }

  private func failWrite(
    code: RefloatConfigErrorCode,
    message: String,
    opId: String,
    resumePolling resume: Bool,
    phase: ConfigWritePhaseTag,
    rawConfig: [UInt8]?,
    demotedWriteBase: Bool
  ) {
    cancelQueuedSetFrames()
    let callbacks = writeCallbacks
    writeCallbacks = nil
    resumePolling(resume)
    let baseProperties: [String: Any?] = [
      "operation_id": opId,
      "message": message,
      "error_code": code.rawValue,
      "phase": phase.rawValue,
      "firmware": port.connection().fwVersion,
    ]
    if demotedWriteBase {
      port.captureDiagnostic("board_config_write_base_demoted", properties: baseProperties)
    }
    var failureProperties = baseProperties
    failureProperties["raw_config_length"] = rawConfig?.count
    port.captureDiagnostic("profile_push_failed", properties: failureProperties)
    callbacks?.onError(code.rawValue, message)
  }

  private func idleBlockReason(
    _ connection: ConfigConnectionSnapshot,
    _ referenceMs: Int64,
    minRideStateAtMs: Int64? = nil
  ) -> String? {
    let freshSinceMs = max(minRideStateAtMs ?? Int64.min, BoardIdleGate.freshSinceMs(referenceMs))
    return BoardIdleGate.blockReason(connection.rideState, freshSinceMs: freshSinceMs)
  }
}

private func wallNowMs() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
