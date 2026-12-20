import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/ConfigRWEvents.kt
public enum ConfigRWEvent {
  case startRead(
    opId: String,
    canId: Int?,
    transport: BoardTransport,
    wasPolling: Bool,
    appBoardId: String?,
    fwVersion: String?,
    refloatBaseVersion: String?,
    cachedSchema: CachedRefloatSchema? = nil,
    fallbackRefloatVersion: String? = nil
  )
  case startWrite(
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
  )
  case xmlPayloadReceived([UInt8])
  case infoPayloadReceived([UInt8])
  case configBytesPayloadReceived(payload: [UInt8], capturedAtMs: Int64)
  case rideStateReceived(rideState: BoardRideState, nowMs: Int64)
  case setConfigResponseReceived([UInt8])
  case timeout(RefloatConfigErrorCode)
  case gattWriteFailed(String)
  case setConfigBlocked(message: String, code: RefloatConfigErrorCode = .BOARD_NOT_IDLE)
  case sessionTerminated(String)
}
