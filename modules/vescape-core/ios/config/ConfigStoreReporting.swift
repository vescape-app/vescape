import Foundation

extension BoardConfigStore {
  static let shared = BoardConfigStore(
    onInvalidIgnoredFields: { error in
      RecordingStorageFailure.reportRead(operation: "board_config_ignored_fields_read", error: error)
    },
    onInvalidSchemaXml: { error in
      RecordingStorageFailure.reportRead(operation: "board_config_schema_parse", error: error)
    }
  ) { VescapeDatabase.pool }
}

extension MotorConfigStore {
  static let shared = MotorConfigStore(
    onInvalidIgnoredFields: { error in
      RecordingStorageFailure.reportRead(operation: "board_config_ignored_fields_read", error: error)
    }
  ) { VescapeDatabase.pool }
}
