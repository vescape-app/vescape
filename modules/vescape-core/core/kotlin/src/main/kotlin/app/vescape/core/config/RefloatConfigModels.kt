package app.vescape.core.config

// @parity /modules/vescape-core/core/swift/config/RefloatConfigErrorCode.swift
// @parity /modules/vescape-core/src/index.ts `RefloatConfigErrorCode`
enum class RefloatConfigErrorCode {
  BOARD_NOT_CONNECTED,
  LINK_NOT_TRUSTED,
  CAN_ID_UNAVAILABLE,
  GATT_NOT_WRITABLE,
  CONFIG_REQUEST_IN_FLIGHT,
  CONFIG_SCHEMA_TIMEOUT,
  CONFIG_READ_TIMEOUT,
  CONFIG_READ_FAILED,
  CONFIG_WRITE_TIMEOUT,
  CONFIG_WRITE_FAILED,
  CONFIG_VERIFY_FAILED,
  UNEXPECTED_CONFIG_RESPONSE,
  UNSUPPORTED_SCHEMA,
  CONFIG_SCHEMA_MISMATCH,
  CONFIG_DECODE_FAILED,
  CONFIG_ENCODE_FAILED,
  CONFIG_VALUE_INVALID,
  BOARD_NOT_IDLE,
  PROFILE_NOT_FOUND,
  PROFILE_BOARD_MISMATCH,
  REVISION_NOT_FOUND,
  SCHEMA_NOT_FOUND,
  INVALID_CONFIG_XML,
  UNSUPPORTED_PLATFORM,
}

/**
 * @parity /modules/vescape-core/core/swift/config/RefloatConfigErrorCode.swift `BoardConfigOperationOrigin`
 */
sealed class BoardConfigOperationOrigin {
  data object FreshRead : BoardConfigOperationOrigin()

  data class VescapeWrite(
    val source: BoardConfigRevisionSource = BoardConfigRevisionSource.APP,
    val tuneProfileId: String? = null,
  ) : BoardConfigOperationOrigin()
}
