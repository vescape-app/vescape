/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/RefloatConfigModels.kt `RefloatConfigErrorCode`
/// @parity /modules/vescape-core/src/index.ts `RefloatConfigErrorCode`
public enum RefloatConfigErrorCode: String, Equatable {
  case BOARD_NOT_CONNECTED
  case LINK_NOT_TRUSTED
  case CAN_ID_UNAVAILABLE
  case GATT_NOT_WRITABLE
  case CONFIG_REQUEST_IN_FLIGHT
  case CONFIG_SCHEMA_TIMEOUT
  case CONFIG_READ_TIMEOUT
  case CONFIG_READ_FAILED
  case CONFIG_WRITE_TIMEOUT
  case CONFIG_WRITE_FAILED
  case CONFIG_VERIFY_FAILED
  case UNEXPECTED_CONFIG_RESPONSE
  case UNSUPPORTED_SCHEMA
  case CONFIG_SCHEMA_MISMATCH
  case CONFIG_DECODE_FAILED
  case CONFIG_ENCODE_FAILED
  case CONFIG_VALUE_INVALID
  case BOARD_NOT_IDLE
  case PROFILE_NOT_FOUND
  case PROFILE_BOARD_MISMATCH
  case REVISION_NOT_FOUND
  case SCHEMA_NOT_FOUND
  case INVALID_CONFIG_XML
  case UNSUPPORTED_PLATFORM
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/RefloatConfigModels.kt `BoardConfigOperationOrigin`
public enum BoardConfigOperationOrigin: Equatable {
  case freshRead
  case vescapeWrite(source: BoardConfigRevisionSource = .app, tuneProfileId: String? = nil)
}
