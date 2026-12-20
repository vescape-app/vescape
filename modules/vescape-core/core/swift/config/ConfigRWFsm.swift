import Foundation

public let CONFIG_CHUNK_LENGTH = 384
public let CONFIG_SCHEMA_TIMEOUT_MS: Int64 = 10_000
public let CONFIG_READ_TIMEOUT_MS: Int64 = 8_000
public let CONFIG_WRITE_TIMEOUT_MS: Int64 = 10_000

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/ConfigRWFsm.kt
public enum ConfigRWFsm {
  public static func apply(
    state: ConfigRWState,
    event: ConfigRWEvent
  ) -> (ConfigRWState, [ConfigRWEffect]) {
    let (next, effects) = reduce(state: state, event: event)
    let isSetConfigBlocked: Bool
    if case .setConfigBlocked = event { isSetConfigBlocked = true } else { isSetConfigBlocked = false }
    let hasWriteFailure = effects.contains {
      if case .emitWriteFailure = $0 { return true }
      return false
    }
    let uncertain = setConfigSent(state) && !isSetConfigBlocked && hasWriteFailure
    if !uncertain { return (next, effects) }
    let annotated: [ConfigRWEffect] = effects.map { effect in
      guard case let .emitWriteFailure(code, message, opId, resumePolling, phase, rawConfig, _) = effect else {
        return effect
      }
      return .emitWriteFailure(
        code: code,
        message: message,
        opId: opId,
        resumePolling: resumePolling,
        phase: phase,
        rawConfig: rawConfig,
        demotedWriteBase: true
      )
    }
    return (next, [.demoteWriteBase] + annotated)
  }

  private static func setConfigSent(_ state: ConfigRWState) -> Bool {
    switch state {
    case .writeAwaitingSetAck, .writeVerifying: return true
    default: return false
    }
  }

  private static func reduce(
    state: ConfigRWState,
    event: ConfigRWEvent
  ) -> (ConfigRWState, [ConfigRWEffect]) {
    switch event {
    case let .startRead(opId, canId, transport, wasPolling, appBoardId, fwVersion, refloatBaseVersion, cachedSchema, fallbackRefloatVersion):
      return onStartRead(
        state: state,
        opId: opId,
        canId: canId,
        transport: transport,
        wasPolling: wasPolling,
        appBoardId: appBoardId,
        fwVersion: fwVersion,
        refloatBaseVersion: refloatBaseVersion,
        cachedSchema: cachedSchema,
        fallbackRefloatVersion: fallbackRefloatVersion
      )
    case let .startWrite(opId, canId, transport, wasPolling, intent, appBoardId, fwVersion, refloatBaseVersion, refloatVersion, writeBase, startedAtMs):
      return onStartWrite(
        state: state,
        opId: opId,
        canId: canId,
        transport: transport,
        wasPolling: wasPolling,
        intent: intent,
        appBoardId: appBoardId,
        fwVersion: fwVersion,
        refloatBaseVersion: refloatBaseVersion,
        refloatVersion: refloatVersion,
        writeBase: writeBase,
        startedAtMs: startedAtMs
      )
    case let .infoPayloadReceived(payload):
      return onInfo(state: state, payload: payload)
    case let .xmlPayloadReceived(payload):
      return onXml(state: state, payload: payload)
    case let .configBytesPayloadReceived(payload, capturedAtMs):
      return onConfigBytes(state: state, payload: payload, capturedAtMs: capturedAtMs)
    case let .rideStateReceived(rideState, nowMs):
      return onRideState(state: state, rideState: rideState, nowMs: nowMs)
    case let .setConfigResponseReceived(payload):
      return onSetAck(state: state, payload: payload)
    case let .timeout(code):
      return onTimeout(state: state, code: code)
    case let .gattWriteFailed(message):
      return onGattFailed(state: state, message: message)
    case let .setConfigBlocked(message, code):
      return onSetConfigBlocked(state: state, message: message, code: code)
    case let .sessionTerminated(reason):
      return onSessionTerminated(state: state, reason: reason)
    }
  }

  private static func onStartRead(
    state: ConfigRWState,
    opId: String,
    canId: Int?,
    transport: BoardTransport,
    wasPolling: Bool,
    appBoardId: String?,
    fwVersion: String?,
    refloatBaseVersion: String?,
    cachedSchema: CachedRefloatSchema?,
    fallbackRefloatVersion: String?
  ) -> (ConfigRWState, [ConfigRWEffect]) {
    guard case .idle = state else { return (state, []) }
    let ctx = ReadContext(
      opId: opId,
      canId: canId,
      transport: transport,
      wasPolling: wasPolling,
      appBoardId: appBoardId,
      fwVersion: fwVersion,
      refloatBaseVersion: refloatBaseVersion,
      refloatVersion: nil,
      fallbackRefloatVersion: fallbackRefloatVersion
    )
    if let cached = cachedSchema, cached.boardId == appBoardId {
      return (
        .readAwaitingConfig(ctx: ctx, xmlBytes: [], cachedSchema: cached),
        [
          .scheduleTimeout(code: .CONFIG_READ_TIMEOUT, timeoutMs: CONFIG_READ_TIMEOUT_MS),
          .sendFrame(payload: RefloatConfigProtocol.buildGetInfo(transport: ctx.transport)),
          .sendFrame(payload: buildConfigBytesRequest(ctx.transport)),
        ]
      )
    }
    return startXmlRead(
      ctx: ctx,
      leadingFrames: [.sendFrame(payload: RefloatConfigProtocol.buildGetInfo(transport: ctx.transport))]
    )
  }

  private static func startXmlRead(
    ctx: ReadContext,
    leadingFrames: [ConfigRWEffect]
  ) -> (ConfigRWState, [ConfigRWEffect]) {
    (
      .readCollectingXml(ctx: ctx, xmlBytes: [], expectedXmlLength: nil, nextOffset: 0, retried: false),
      [
        .cancelTimeout,
        .scheduleTimeout(code: .CONFIG_SCHEMA_TIMEOUT, timeoutMs: CONFIG_SCHEMA_TIMEOUT_MS),
      ] + leadingFrames + [
        .sendFrame(payload: buildXmlRequest(ctx.transport, expected: nil, nextOffset: 0)),
      ]
    )
  }

  private static func onStartWrite(
    state: ConfigRWState,
    opId: String,
    canId: Int?,
    transport: BoardTransport,
    wasPolling: Bool,
    intent: ConfigWriteIntent,
    appBoardId: String?,
    fwVersion: String?,
    refloatBaseVersion: String?,
    refloatVersion: String?,
    writeBase: BoardConfigWriteBase?,
    startedAtMs: Int64
  ) -> (ConfigRWState, [ConfigRWEffect]) {
    guard case .idle = state else { return (state, []) }
    let ctx = WriteContext(
      opId: opId,
      canId: canId,
      transport: transport,
      wasPolling: wasPolling,
      intent: intent,
      appBoardId: appBoardId,
      fwVersion: fwVersion,
      refloatBaseVersion: refloatBaseVersion,
      refloatVersion: refloatVersion
    )
    if let writeBase {
      return sendWrite(
        ctx: ctx,
        schema: writeBase.schema,
        configBytes: RefloatConfigBytes(
          confInd: 0,
          packageSignature: writeBase.packageSignature,
          config: writeBase.rawConfig
        ),
        capturedAtMs: startedAtMs,
        fromFreshRead: false,
        failPhase: .SENDING_WRITE
      )
    }
    let newState: ConfigRWState = .writeCollectingXml(
      ctx: ctx,
      xmlBytes: [],
      expectedXmlLength: nil,
      nextOffset: 0,
      retried: false
    )
    return (
      newState,
      [
        .scheduleTimeout(code: .CONFIG_SCHEMA_TIMEOUT, timeoutMs: CONFIG_SCHEMA_TIMEOUT_MS),
        .sendFrame(payload: RefloatConfigProtocol.buildGetInfo(transport: ctx.transport)),
        .sendFrame(payload: buildXmlRequest(ctx.transport, expected: nil, nextOffset: 0)),
      ]
    )
  }

  private static func onInfo(
    state: ConfigRWState,
    payload: [UInt8]
  ) -> (ConfigRWState, [ConfigRWEffect]) {
    guard let transport = transportOf(state) else { return (state, []) }
    guard RefloatConfigProtocol.matchesTransport(payload, transport: transport) else { return (state, []) }
    let info: String
    switch RefloatConfigProtocol.parseGetInfoResponse(payload, transport: transport) {
    case let .success(parsed): info = parsed.version
    case .failure: return (state, [])
    }
    switch state {
    case .readCollectingXml(var ctx, let xmlBytes, let expectedXmlLength, let nextOffset, let retried):
      ctx.refloatVersion = info
      return (.readCollectingXml(ctx: ctx, xmlBytes: xmlBytes, expectedXmlLength: expectedXmlLength, nextOffset: nextOffset, retried: retried), [])
    case .readAwaitingConfig(var ctx, let xmlBytes, let cachedSchema):
      ctx.refloatVersion = info
      return (.readAwaitingConfig(ctx: ctx, xmlBytes: xmlBytes, cachedSchema: cachedSchema), [])
    case .writeCollectingXml(var ctx, let xmlBytes, let expectedXmlLength, let nextOffset, let retried):
      ctx.refloatVersion = info
      return (.writeCollectingXml(ctx: ctx, xmlBytes: xmlBytes, expectedXmlLength: expectedXmlLength, nextOffset: nextOffset, retried: retried), [])
    case .writeAwaitingConfig(var ctx, let xmlBytes):
      ctx.refloatVersion = info
      return (.writeAwaitingConfig(ctx: ctx, xmlBytes: xmlBytes), [])
    case .writeAwaitingIdle(var ctx, let schema, let originalConfig, let patchedConfig, let expectedPackageSignature, let minRideStateAtMs):
      ctx.refloatVersion = info
      return (.writeAwaitingIdle(ctx: ctx, schema: schema, originalConfig: originalConfig, patchedConfig: patchedConfig, expectedPackageSignature: expectedPackageSignature, minRideStateAtMs: minRideStateAtMs), [])
    case .writeAwaitingSetAck(var ctx, let schema, let originalConfig, let patchedConfig, let expectedPackageSignature):
      ctx.refloatVersion = info
      return (.writeAwaitingSetAck(ctx: ctx, schema: schema, originalConfig: originalConfig, patchedConfig: patchedConfig, expectedPackageSignature: expectedPackageSignature), [])
    case .writeVerifying(var ctx, let schema, let originalConfig, let patchedConfig, let expectedPackageSignature):
      ctx.refloatVersion = info
      return (.writeVerifying(ctx: ctx, schema: schema, originalConfig: originalConfig, patchedConfig: patchedConfig, expectedPackageSignature: expectedPackageSignature), [])
    case .idle:
      return (state, [])
    }
  }

  private static func onXml(
    state: ConfigRWState,
    payload: [UInt8]
  ) -> (ConfigRWState, [ConfigRWEffect]) {
    switch state {
    case let .readCollectingXml(ctx, xmlBytes, _, expectedOffset, _):
      guard RefloatConfigProtocol.matchesTransport(payload, transport: ctx.transport) else { return (state, []) }
      switch RefloatConfigProtocol.parseCustomConfigXmlResponse(payload, transport: ctx.transport) {
      case let .failure(message):
        return readFailure(ctx: ctx, code: .UNEXPECTED_CONFIG_RESPONSE, message: message, rawConfig: nil)
      case let .success(chunk):
        guard chunk.offset == expectedOffset else { return (state, []) }
        let merged = xmlBytes + chunk.chunk
        let nextOffset = chunk.offset + chunk.chunk.count
        if nextOffset >= chunk.totalLength {
          return (
            .readAwaitingConfig(ctx: ctx, xmlBytes: merged, cachedSchema: nil),
            [
              .cancelTimeout,
              .scheduleTimeout(code: .CONFIG_READ_TIMEOUT, timeoutMs: CONFIG_READ_TIMEOUT_MS),
              .sendFrame(payload: buildConfigBytesRequest(ctx.transport)),
            ]
          )
        }
        return (
          .readCollectingXml(
            ctx: ctx,
            xmlBytes: merged,
            expectedXmlLength: chunk.totalLength,
            nextOffset: nextOffset,
            retried: false
          ),
          [
            .cancelTimeout,
            .scheduleTimeout(code: .CONFIG_SCHEMA_TIMEOUT, timeoutMs: CONFIG_SCHEMA_TIMEOUT_MS),
            .sendFrame(payload: buildXmlRequest(ctx.transport, expected: chunk.totalLength, nextOffset: nextOffset)),
          ]
        )
      }

    case let .writeCollectingXml(ctx, xmlBytes, _, expectedOffset, _):
      guard RefloatConfigProtocol.matchesTransport(payload, transport: ctx.transport) else { return (state, []) }
      switch RefloatConfigProtocol.parseCustomConfigXmlResponse(payload, transport: ctx.transport) {
      case let .failure(message):
        return writeFailure(
          ctx: ctx,
          code: .UNEXPECTED_CONFIG_RESPONSE,
          message: message,
          phase: .READING_SCHEMA,
          rawConfig: nil
        )
      case let .success(chunk):
        guard chunk.offset == expectedOffset else { return (state, []) }
        let merged = xmlBytes + chunk.chunk
        let nextOffset = chunk.offset + chunk.chunk.count
        if nextOffset >= chunk.totalLength {
          return (
            .writeAwaitingConfig(ctx: ctx, xmlBytes: merged),
            [
              .cancelTimeout,
              .scheduleTimeout(code: .CONFIG_READ_TIMEOUT, timeoutMs: CONFIG_READ_TIMEOUT_MS),
              .sendFrame(payload: buildConfigBytesRequest(ctx.transport)),
            ]
          )
        }
        return (
          .writeCollectingXml(
            ctx: ctx,
            xmlBytes: merged,
            expectedXmlLength: chunk.totalLength,
            nextOffset: nextOffset,
            retried: false
          ),
          [
            .cancelTimeout,
            .scheduleTimeout(code: .CONFIG_SCHEMA_TIMEOUT, timeoutMs: CONFIG_SCHEMA_TIMEOUT_MS),
            .sendFrame(payload: buildXmlRequest(ctx.transport, expected: chunk.totalLength, nextOffset: nextOffset)),
          ]
        )
      }

    default:
      return (state, [])
    }
  }

  private static func onConfigBytes(
    state: ConfigRWState,
    payload: [UInt8],
    capturedAtMs: Int64
  ) -> (ConfigRWState, [ConfigRWEffect]) {
    switch state {
    case let .readAwaitingConfig(ctx, xmlBytes, cachedSchema):
      guard RefloatConfigProtocol.matchesTransport(payload, transport: ctx.transport) else { return (state, []) }
      switch RefloatConfigProtocol.parseCustomConfigResponse(payload, transport: ctx.transport) {
      case let .failure(message):
        return readFailure(ctx: ctx, code: .UNEXPECTED_CONFIG_RESPONSE, message: message, rawConfig: nil)
      case let .success(configBytes):
        guard let cachedSchema else {
          return decodeAndCompleteRead(
            ctx: ctx,
            xmlBytes: xmlBytes,
            configBytes: configBytes,
            capturedAtMs: capturedAtMs
          )
        }
        if cachedSchema.matches(refloatVersion: ctx.refloatVersion, packageSignature: configBytes.packageSignature) {
          return decodeAndCompleteRead(
            ctx: ctx,
            xmlBytes: xmlBytes,
            configBytes: configBytes,
            capturedAtMs: capturedAtMs,
            cachedSchema: cachedSchema.schema
          )
        }
        return startXmlRead(ctx: ctx, leadingFrames: [])
      }

    case let .writeAwaitingConfig(ctx, xmlBytes):
      guard RefloatConfigProtocol.matchesTransport(payload, transport: ctx.transport) else { return (state, []) }
      switch RefloatConfigProtocol.parseCustomConfigResponse(payload, transport: ctx.transport) {
      case let .failure(message):
        return writeFailure(
          ctx: ctx,
          code: .UNEXPECTED_CONFIG_RESPONSE,
          message: message,
          phase: .READING_CONFIG,
          rawConfig: nil
        )
      case let .success(configBytes):
        return encodeAndSendWrite(
          ctx: ctx,
          xmlBytes: xmlBytes,
          configBytes: configBytes,
          capturedAtMs: capturedAtMs
        )
      }

    case let .writeVerifying(ctx, schema, originalConfig, patchedConfig, expectedPackageSignature):
      guard RefloatConfigProtocol.matchesTransport(payload, transport: ctx.transport) else { return (state, []) }
      switch RefloatConfigProtocol.parseCustomConfigResponse(payload, transport: ctx.transport) {
      case let .failure(message):
        return writeFailure(
          ctx: ctx,
          code: .UNEXPECTED_CONFIG_RESPONSE,
          message: message,
          phase: .VERIFYING,
          rawConfig: originalConfig
        )
      case let .success(configBytes):
        return verifyAndCompleteWrite(
          ctx: ctx,
          schema: schema,
          originalConfig: originalConfig,
          patchedConfig: patchedConfig,
          expectedPackageSignature: expectedPackageSignature,
          configFromBoard: configBytes,
          capturedAtMs: capturedAtMs
        )
      }

    default:
      return (state, [])
    }
  }

  private static func onRideState(
    state: ConfigRWState,
    rideState: BoardRideState,
    nowMs: Int64
  ) -> (ConfigRWState, [ConfigRWEffect]) {
    guard case let .writeAwaitingIdle(ctx, schema, originalConfig, patchedConfig, expectedPackageSignature, minRideStateAtMs) = state else {
      return (state, [])
    }
    guard rideState.receivedAtMs >= minRideStateAtMs else { return (state, []) }
    let freshSinceMs = max(minRideStateAtMs, BoardIdleGate.freshSinceMs(nowMs))
    if let reason = BoardIdleGate.blockReason(rideState, freshSinceMs: freshSinceMs) {
      return writeFailure(
        ctx: ctx,
        code: .BOARD_NOT_IDLE,
        message: reason,
        phase: .SENDING_WRITE,
        rawConfig: originalConfig
      )
    }
    return (
      .writeAwaitingSetAck(
        ctx: ctx,
        schema: schema,
        originalConfig: originalConfig,
        patchedConfig: patchedConfig,
        expectedPackageSignature: expectedPackageSignature
      ),
      [
        .cancelTimeout,
        .scheduleTimeout(code: .CONFIG_WRITE_TIMEOUT, timeoutMs: CONFIG_WRITE_TIMEOUT_MS),
        .sendFrame(
          payload: RefloatConfigProtocol.buildSetCustomConfig(
            transport: ctx.transport,
            confInd: 0,
            packageSignature: expectedPackageSignature,
            configBytes: patchedConfig
          ),
          requiresIdleBoard: true,
          minRideStateAtMs: minRideStateAtMs,
          frameTag: setFrameTag(ctx.opId)
        ),
      ]
    )
  }

  private static func onSetAck(
    state: ConfigRWState,
    payload: [UInt8]
  ) -> (ConfigRWState, [ConfigRWEffect]) {
    guard case let .writeAwaitingSetAck(ctx, schema, originalConfig, patchedConfig, expectedPackageSignature) = state else {
      return (state, [])
    }
    guard RefloatConfigProtocol.matchesTransport(payload, transport: ctx.transport) else { return (state, []) }
    switch RefloatConfigProtocol.parseSetCustomConfigResponse(payload, transport: ctx.transport) {
    case let .failure(message):
      return writeFailure(
        ctx: ctx,
        code: .CONFIG_WRITE_FAILED,
        message: message,
        phase: .SENDING_WRITE,
        rawConfig: originalConfig
      )
    case .success:
      return (
        .writeVerifying(
          ctx: ctx,
          schema: schema,
          originalConfig: originalConfig,
          patchedConfig: patchedConfig,
          expectedPackageSignature: expectedPackageSignature
        ),
        [
          .cancelTimeout,
          .scheduleTimeout(code: .CONFIG_READ_TIMEOUT, timeoutMs: CONFIG_READ_TIMEOUT_MS),
          .sendFrame(payload: buildConfigBytesRequest(ctx.transport)),
        ]
      )
    }
  }

  private static func onTimeout(
    state: ConfigRWState,
    code: RefloatConfigErrorCode
  ) -> (ConfigRWState, [ConfigRWEffect]) {
    let message = "Timed out reading Refloat config"
    switch state {
    case let .readCollectingXml(ctx, xmlBytes, expectedXmlLength, nextOffset, retried):
      if !retried {
        return (
          .readCollectingXml(
            ctx: ctx,
            xmlBytes: xmlBytes,
            expectedXmlLength: expectedXmlLength,
            nextOffset: nextOffset,
            retried: true
          ),
          [
            .scheduleTimeout(code: .CONFIG_SCHEMA_TIMEOUT, timeoutMs: CONFIG_SCHEMA_TIMEOUT_MS),
            .sendFrame(payload: buildXmlRequest(ctx.transport, expected: expectedXmlLength, nextOffset: nextOffset)),
          ]
        )
      }
      return readFailure(ctx: ctx, code: code, message: "\(message) at XML offset \(nextOffset)", rawConfig: nil)
    case let .readAwaitingConfig(ctx, _, _):
      return readFailure(ctx: ctx, code: code, message: message, rawConfig: nil)
    case let .writeCollectingXml(ctx, xmlBytes, expectedXmlLength, nextOffset, retried):
      if !retried {
        return (
          .writeCollectingXml(
            ctx: ctx,
            xmlBytes: xmlBytes,
            expectedXmlLength: expectedXmlLength,
            nextOffset: nextOffset,
            retried: true
          ),
          [
            .scheduleTimeout(code: .CONFIG_SCHEMA_TIMEOUT, timeoutMs: CONFIG_SCHEMA_TIMEOUT_MS),
            .sendFrame(payload: buildXmlRequest(ctx.transport, expected: expectedXmlLength, nextOffset: nextOffset)),
          ]
        )
      }
      return writeFailure(
        ctx: ctx,
        code: code,
        message: "\(message) at XML offset \(nextOffset)",
        phase: .READING_SCHEMA,
        rawConfig: nil
      )
    case let .writeAwaitingConfig(ctx, _):
      return writeFailure(ctx: ctx, code: code, message: message, phase: .READING_CONFIG, rawConfig: nil)
    case let .writeAwaitingIdle(ctx, _, originalConfig, _, _, _):
      return writeFailure(
        ctx: ctx,
        code: .BOARD_NOT_IDLE,
        message: "No fresh telemetry shows the board idle",
        phase: .SENDING_WRITE,
        rawConfig: originalConfig
      )
    case let .writeAwaitingSetAck(ctx, _, originalConfig, _, _):
      return writeFailure(ctx: ctx, code: code, message: message, phase: .SENDING_WRITE, rawConfig: originalConfig)
    case let .writeVerifying(ctx, _, originalConfig, _, _):
      return writeFailure(ctx: ctx, code: code, message: message, phase: .VERIFYING, rawConfig: originalConfig)
    case .idle:
      return (state, [])
    }
  }

  private static func onGattFailed(
    state: ConfigRWState,
    message: String
  ) -> (ConfigRWState, [ConfigRWEffect]) {
    switch state {
    case let .readCollectingXml(ctx, _, _, _, _), let .readAwaitingConfig(ctx, _, _):
      return readFailure(ctx: ctx, code: .GATT_NOT_WRITABLE, message: message, rawConfig: nil)
    case let .writeCollectingXml(ctx, _, _, _, _):
      return writeFailure(ctx: ctx, code: .GATT_NOT_WRITABLE, message: message, phase: .READING_SCHEMA, rawConfig: nil)
    case let .writeAwaitingConfig(ctx, _):
      return writeFailure(ctx: ctx, code: .GATT_NOT_WRITABLE, message: message, phase: .READING_CONFIG, rawConfig: nil)
    case let .writeAwaitingIdle(ctx, _, originalConfig, _, _, _):
      return writeFailure(ctx: ctx, code: .GATT_NOT_WRITABLE, message: message, phase: .SENDING_WRITE, rawConfig: originalConfig)
    case let .writeAwaitingSetAck(ctx, _, originalConfig, _, _):
      return writeFailure(ctx: ctx, code: .GATT_NOT_WRITABLE, message: message, phase: .SENDING_WRITE, rawConfig: originalConfig)
    case let .writeVerifying(ctx, _, originalConfig, _, _):
      return writeFailure(ctx: ctx, code: .GATT_NOT_WRITABLE, message: message, phase: .VERIFYING, rawConfig: originalConfig)
    case .idle:
      return (state, [])
    }
  }

  private static func onSetConfigBlocked(
    state: ConfigRWState,
    message: String,
    code: RefloatConfigErrorCode
  ) -> (ConfigRWState, [ConfigRWEffect]) {
    guard case let .writeAwaitingSetAck(ctx, _, originalConfig, _, _) = state else { return (state, []) }
    return writeFailure(ctx: ctx, code: code, message: message, phase: .SENDING_WRITE, rawConfig: originalConfig)
  }

  private static func onSessionTerminated(
    state: ConfigRWState,
    reason: String
  ) -> (ConfigRWState, [ConfigRWEffect]) {
    let code: RefloatConfigErrorCode = .BOARD_NOT_CONNECTED
    switch state {
    case let .readCollectingXml(ctx, _, _, _, _), let .readAwaitingConfig(ctx, _, _):
      return readTerminated(ctx: ctx, code: code, message: reason)
    case let .writeCollectingXml(ctx, _, _, _, _):
      return writeTerminated(ctx: ctx, code: code, message: reason, phase: .READING_SCHEMA, rawConfig: nil)
    case let .writeAwaitingConfig(ctx, _):
      return writeTerminated(ctx: ctx, code: code, message: reason, phase: .READING_CONFIG, rawConfig: nil)
    case let .writeAwaitingIdle(ctx, _, originalConfig, _, _, _):
      return writeTerminated(ctx: ctx, code: code, message: reason, phase: .SENDING_WRITE, rawConfig: originalConfig)
    case let .writeAwaitingSetAck(ctx, _, originalConfig, _, _):
      return writeTerminated(ctx: ctx, code: code, message: reason, phase: .SENDING_WRITE, rawConfig: originalConfig)
    case let .writeVerifying(ctx, _, originalConfig, _, _):
      return writeTerminated(ctx: ctx, code: code, message: reason, phase: .VERIFYING, rawConfig: originalConfig)
    case .idle:
      return (state, [])
    }
  }

  private static func decodeAndCompleteRead(
    ctx: ReadContext,
    xmlBytes: [UInt8],
    configBytes: RefloatConfigBytes,
    capturedAtMs: Int64,
    cachedSchema: RefloatConfigSchema? = nil
  ) -> (ConfigRWState, [ConfigRWEffect]) {
    let rawConfig = configBytes.config
    do {
      let schema = try cachedSchema ?? RefloatConfigSchemaParser.parse(xmlBytes)
      let resolvedRefloatVersion = ctx.refloatVersion ?? ctx.fallbackRefloatVersion
      let boardConfigValues = try RefloatConfigDecoder.decodeBoardConfigValues(
        schema: schema,
        configBytes: configBytes,
        boardId: ctx.appBoardId,
        refloatBaseVersion: ctx.refloatBaseVersion ?? RefloatConfigProtocol.normalizeBaseVersion(resolvedRefloatVersion),
        capturedAt: capturedAtMs,
        refloatVersion: resolvedRefloatVersion
      )
      let nextCachedSchema: CachedRefloatSchema?
      if let boardId = ctx.appBoardId, let version = ctx.refloatVersion {
        nextCachedSchema = CachedRefloatSchema(
          boardId: boardId,
          refloatVersion: version,
          packageSignature: configBytes.packageSignature,
          schema: schema
        )
      } else {
        nextCachedSchema = nil
      }
      return (
        .idle,
        [
          .cancelTimeout,
          .emitReadComplete(
            boardConfigValues: boardConfigValues,
            resumePolling: ctx.wasPolling,
            cachedSchema: nextCachedSchema
          ),
        ]
      )
    } catch let error as RefloatConfigSchemaException {
      return (
        .idle,
        [
          .cancelTimeout,
          .dumpDebugBytes(xmlBytes: xmlBytes, configBytes: rawConfig),
          .emitReadFailure(
            code: .UNSUPPORTED_SCHEMA,
            message: error.message,
            opId: ctx.opId,
            resumePolling: ctx.wasPolling,
            rawConfig: rawConfig
          ),
        ]
      )
    } catch let error as RefloatConfigDecodeException {
      return (
        .idle,
        [
          .cancelTimeout,
          .dumpDebugBytes(xmlBytes: xmlBytes, configBytes: rawConfig),
          .emitReadFailure(
            code: .CONFIG_DECODE_FAILED,
            message: error.message,
            opId: ctx.opId,
            resumePolling: ctx.wasPolling,
            rawConfig: rawConfig
          ),
        ]
      )
    } catch {
      return (
        .idle,
        [
          .cancelTimeout,
          .dumpDebugBytes(xmlBytes: xmlBytes, configBytes: rawConfig),
          .emitReadFailure(
            code: .CONFIG_DECODE_FAILED,
            message: error.localizedDescription,
            opId: ctx.opId,
            resumePolling: ctx.wasPolling,
            rawConfig: rawConfig
          ),
        ]
      )
    }
  }

  private static func encodeAndSendWrite(
    ctx: WriteContext,
    xmlBytes: [UInt8],
    configBytes: RefloatConfigBytes,
    capturedAtMs: Int64
  ) -> (ConfigRWState, [ConfigRWEffect]) {
    let rawConfig = configBytes.config
    do {
      let schema = try RefloatConfigSchemaParser.parse(xmlBytes)
      return sendWrite(
        ctx: ctx,
        schema: schema,
        configBytes: configBytes,
        capturedAtMs: capturedAtMs,
        fromFreshRead: true,
        failPhase: .READING_CONFIG
      )
    } catch let error as RefloatConfigSchemaException {
      return writeFailure(
        ctx: ctx,
        code: .UNSUPPORTED_SCHEMA,
        message: error.message,
        phase: .READING_CONFIG,
        rawConfig: rawConfig
      )
    } catch {
      return writeFailure(
        ctx: ctx,
        code: .CONFIG_WRITE_FAILED,
        message: error.localizedDescription,
        phase: .READING_CONFIG,
        rawConfig: rawConfig
      )
    }
  }

  private static func sendWrite(
    ctx: WriteContext,
    schema: RefloatConfigSchema,
    configBytes: RefloatConfigBytes,
    capturedAtMs: Int64,
    fromFreshRead: Bool,
    failPhase: ConfigWritePhaseTag
  ) -> (ConfigRWState, [ConfigRWEffect]) {
    let rawConfig = configBytes.config
    if case let .changeset(_, _, expectedSchemaHash) = ctx.intent,
       let expectedSchemaHash,
       !expectedSchemaHash.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
       schema.hash != expectedSchemaHash {
      return writeFailure(
        ctx: ctx,
        code: .CONFIG_SCHEMA_MISMATCH,
        message: "Board config schema changed (expected \(expectedSchemaHash), got \(schema.hash))",
        phase: failPhase,
        rawConfig: rawConfig
      )
    }
    do {
      let freshValues: BoardConfigValues? = fromFreshRead
        ? try RefloatConfigDecoder.decodeBoardConfigValues(
            schema: schema,
            configBytes: configBytes,
            boardId: ctx.appBoardId,
            refloatBaseVersion: ctx.refloatBaseVersion,
            capturedAt: capturedAtMs,
            refloatVersion: ctx.refloatVersion
          )
        : nil
      let changes = resolveChanges(ctx.intent, schema: schema)
      let encoded = try RefloatConfigEncoder.encodeChangeset(
        schema: schema,
        rawConfig: rawConfig,
        changes: changes
      )
      if encoded.changedFieldIds.isEmpty {
        let values = try freshValues ?? RefloatConfigDecoder.decodeBoardConfigValues(
          schema: schema,
          configBytes: configBytes,
          boardId: ctx.appBoardId,
          refloatBaseVersion: ctx.refloatBaseVersion,
          capturedAt: capturedAtMs,
          refloatVersion: ctx.refloatVersion
        )
        return (
          .idle,
          [
            .cancelTimeout,
            .emitWriteComplete(
              boardConfigValues: values,
              resumePolling: ctx.wasPolling,
              origin: .freshRead,
              emitBoardConfigValues: fromFreshRead
            ),
          ]
        )
      }
      if fromFreshRead {
        return (
          .writeAwaitingIdle(
            ctx: ctx,
            schema: schema,
            originalConfig: rawConfig,
            patchedConfig: encoded.rawConfig,
            expectedPackageSignature: configBytes.packageSignature,
            minRideStateAtMs: capturedAtMs
          ),
          [
            .emitBoardConfigValues(boardConfigValues: freshValues!, origin: .freshRead),
            .cancelTimeout,
            .scheduleTimeout(code: .BOARD_NOT_IDLE, timeoutMs: CONFIG_READ_TIMEOUT_MS),
            .sendFrame(payload: RefloatConfigProtocol.buildGetAllData(transport: ctx.transport)),
          ]
        )
      }
      return (
        .writeAwaitingSetAck(
          ctx: ctx,
          schema: schema,
          originalConfig: rawConfig,
          patchedConfig: encoded.rawConfig,
          expectedPackageSignature: configBytes.packageSignature
        ),
        [
          .cancelTimeout,
          .scheduleTimeout(code: .CONFIG_WRITE_TIMEOUT, timeoutMs: CONFIG_WRITE_TIMEOUT_MS),
          .sendFrame(
            payload: RefloatConfigProtocol.buildSetCustomConfig(
              transport: ctx.transport,
              confInd: 0,
              packageSignature: configBytes.packageSignature,
              configBytes: encoded.rawConfig
            ),
            requiresIdleBoard: true,
            frameTag: setFrameTag(ctx.opId)
          ),
        ]
      )
    } catch let error as RefloatConfigEncodeException {
      return writeFailure(ctx: ctx, code: error.code, message: error.message, phase: failPhase, rawConfig: rawConfig)
    } catch let error as RefloatConfigDecodeException {
      return writeFailure(ctx: ctx, code: .CONFIG_DECODE_FAILED, message: error.message, phase: failPhase, rawConfig: rawConfig)
    } catch {
      return writeFailure(ctx: ctx, code: .CONFIG_WRITE_FAILED, message: error.localizedDescription, phase: failPhase, rawConfig: rawConfig)
    }
  }

  private static func resolveChanges(_ intent: ConfigWriteIntent, schema: RefloatConfigSchema) -> [String: Any] {
    switch intent {
    case let .changeset(changes, _, _):
      return changes
    case let .profile(_, fields):
      let schemaIds = Set(schema.fields.map(\.id))
      let internalSchemaIds = RefloatConfigEncoder.collectInternalSchemaFieldIds(schema)
      return fields.filter { fieldId, _ in
        schemaIds.contains(fieldId)
          && !RefloatConfigEncoder.isInternalField(fieldId, internalSchemaIds: internalSchemaIds)
      }
    }
  }

  private static func verifyAndCompleteWrite(
    ctx: WriteContext,
    schema: RefloatConfigSchema,
    originalConfig: [UInt8],
    patchedConfig: [UInt8],
    expectedPackageSignature: UInt32,
    configFromBoard: RefloatConfigBytes,
    capturedAtMs: Int64
  ) -> (ConfigRWState, [ConfigRWEffect]) {
    guard configFromBoard.packageSignature == expectedPackageSignature else {
      return writeFailure(
        ctx: ctx,
        code: .CONFIG_VERIFY_FAILED,
        message: "Verification failed: package signature mismatch (expected \(expectedPackageSignature), got \(configFromBoard.packageSignature))",
        phase: .VERIFYING,
        rawConfig: originalConfig
      )
    }
    switch RefloatConfigWriteVerifier.verify(schema: schema, written: patchedConfig, readBack: configFromBoard.config) {
    case let .failure(message):
      return writeFailure(
        ctx: ctx,
        code: .CONFIG_VERIFY_FAILED,
        message: message,
        phase: .VERIFYING,
        rawConfig: originalConfig
      )
    case .success:
      break
    }
    do {
      let values = try RefloatConfigDecoder.decodeBoardConfigValues(
        schema: schema,
        configBytes: configFromBoard,
        boardId: ctx.appBoardId,
        refloatBaseVersion: ctx.refloatBaseVersion,
        capturedAt: capturedAtMs,
        refloatVersion: ctx.refloatVersion
      )
      let origin: BoardConfigOperationOrigin
      switch ctx.intent {
      case let .changeset(_, source, _):
        origin = .vescapeWrite(source: source, tuneProfileId: nil)
      case let .profile(profileId, _):
        origin = .vescapeWrite(source: .app, tuneProfileId: profileId)
      }
      return (
        .idle,
        [
          .cancelTimeout,
          .emitWriteComplete(
            boardConfigValues: values,
            resumePolling: ctx.wasPolling,
            origin: origin
          ),
        ]
      )
    } catch let error as RefloatConfigDecodeException {
      return writeFailure(
        ctx: ctx,
        code: .CONFIG_VERIFY_FAILED,
        message: error.message,
        phase: .VERIFYING,
        rawConfig: originalConfig
      )
    } catch {
      return writeFailure(
        ctx: ctx,
        code: .CONFIG_VERIFY_FAILED,
        message: error.localizedDescription,
        phase: .VERIFYING,
        rawConfig: originalConfig
      )
    }
  }

  private static func readFailure(
    ctx: ReadContext,
    code: RefloatConfigErrorCode,
    message: String,
    rawConfig: [UInt8]?
  ) -> (ConfigRWState, [ConfigRWEffect]) {
    (
      .idle,
      [
        .cancelTimeout,
        .emitReadFailure(
          code: code,
          message: message,
          opId: ctx.opId,
          resumePolling: ctx.wasPolling,
          rawConfig: rawConfig
        ),
      ]
    )
  }

  private static func readTerminated(
    ctx: ReadContext,
    code: RefloatConfigErrorCode,
    message: String
  ) -> (ConfigRWState, [ConfigRWEffect]) {
    (
      .idle,
      [
        .cancelTimeout,
        .emitReadFailure(
          code: code,
          message: message,
          opId: ctx.opId,
          resumePolling: false,
          rawConfig: nil
        ),
      ]
    )
  }

  private static func writeFailure(
    ctx: WriteContext,
    code: RefloatConfigErrorCode,
    message: String,
    phase: ConfigWritePhaseTag,
    rawConfig: [UInt8]?
  ) -> (ConfigRWState, [ConfigRWEffect]) {
    (
      .idle,
      [
        .cancelTimeout,
        .emitWriteFailure(
          code: code,
          message: message,
          opId: ctx.opId,
          resumePolling: ctx.wasPolling,
          phase: phase,
          rawConfig: rawConfig
        ),
      ]
    )
  }

  private static func writeTerminated(
    ctx: WriteContext,
    code: RefloatConfigErrorCode,
    message: String,
    phase: ConfigWritePhaseTag,
    rawConfig: [UInt8]?
  ) -> (ConfigRWState, [ConfigRWEffect]) {
    (
      .idle,
      [
        .cancelTimeout,
        .emitWriteFailure(
          code: code,
          message: message,
          opId: ctx.opId,
          resumePolling: false,
          phase: phase,
          rawConfig: rawConfig
        ),
      ]
    )
  }

  public static func transportOf(_ state: ConfigRWState) -> BoardTransport? {
    switch state {
    case let .readCollectingXml(ctx, _, _, _, _), let .readAwaitingConfig(ctx, _, _):
      return ctx.transport
    case let .writeCollectingXml(ctx, _, _, _, _), let .writeAwaitingConfig(ctx, _):
      return ctx.transport
    case let .writeAwaitingIdle(ctx, _, _, _, _, _),
      let .writeAwaitingSetAck(ctx, _, _, _, _),
      let .writeVerifying(ctx, _, _, _, _):
      return ctx.transport
    case .idle:
      return nil
    }
  }

  public static func setFrameTag(_ opId: String) -> String { "config-set:\(opId)" }

  private static func buildXmlRequest(_ transport: BoardTransport, expected: Int?, nextOffset: Int) -> [UInt8] {
    let length = max(0, min(expected.map { $0 - nextOffset } ?? CONFIG_CHUNK_LENGTH, CONFIG_CHUNK_LENGTH))
    return RefloatConfigProtocol.buildGetCustomConfigXml(
      transport: transport,
      confInd: 0,
      length: length,
      offset: nextOffset
    )
  }

  private static func buildConfigBytesRequest(_ transport: BoardTransport) -> [UInt8] {
    RefloatConfigProtocol.buildGetCustomConfig(transport: transport, confInd: 0)
  }
}
