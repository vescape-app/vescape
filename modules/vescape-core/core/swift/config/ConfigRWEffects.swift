import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/ConfigRWEffects.kt
public enum ConfigRWEffect {
  case sendFrame(
    payload: [UInt8],
    requiresIdleBoard: Bool = false,
    minRideStateAtMs: Int64? = nil,
    frameTag: String? = nil
  )
  case scheduleTimeout(
    code: RefloatConfigErrorCode,
    timeoutMs: Int64
  )
  case cancelTimeout
  case demoteWriteBase
  case emitBoardConfigValues(
    boardConfigValues: BoardConfigValues,
    origin: BoardConfigOperationOrigin
  )
  case emitReadComplete(
    boardConfigValues: BoardConfigValues,
    resumePolling: Bool,
    cachedSchema: CachedRefloatSchema? = nil
  )
  case emitReadFailure(
    code: RefloatConfigErrorCode,
    message: String,
    opId: String,
    resumePolling: Bool,
    rawConfig: [UInt8]?
  )
  case emitWriteComplete(
    boardConfigValues: BoardConfigValues,
    resumePolling: Bool,
    origin: BoardConfigOperationOrigin = .vescapeWrite(),
    emitBoardConfigValues: Bool = true
  )
  case emitWriteFailure(
    code: RefloatConfigErrorCode,
    message: String,
    opId: String,
    resumePolling: Bool,
    phase: ConfigWritePhaseTag,
    rawConfig: [UInt8]?,
    demotedWriteBase: Bool = false
  )
  case dumpDebugBytes(
    xmlBytes: [UInt8],
    configBytes: [UInt8]
  )
}
