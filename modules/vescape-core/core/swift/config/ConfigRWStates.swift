import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/ConfigRWStates.kt `ReadContext`
public struct ReadContext {
  public let opId: String
  public let canId: Int?
  public let transport: BoardTransport
  public let wasPolling: Bool
  public let appBoardId: String?
  public let fwVersion: String?
  public let refloatBaseVersion: String?
  public var refloatVersion: String?
  public let fallbackRefloatVersion: String?

  public init(
    opId: String,
    canId: Int?,
    transport: BoardTransport,
    wasPolling: Bool,
    appBoardId: String?,
    fwVersion: String?,
    refloatBaseVersion: String? = nil,
    refloatVersion: String? = nil,
    fallbackRefloatVersion: String? = nil
  ) {
    self.opId = opId
    self.canId = canId
    self.transport = transport
    self.wasPolling = wasPolling
    self.appBoardId = appBoardId
    self.fwVersion = fwVersion
    self.refloatBaseVersion = refloatBaseVersion
    self.refloatVersion = refloatVersion
    self.fallbackRefloatVersion = fallbackRefloatVersion
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/ConfigRWStates.kt `ConfigWriteIntent`
public enum ConfigWriteIntent {
  case changeset(
    changes: [String: Any],
    source: BoardConfigRevisionSource = .app,
    expectedSchemaHash: String? = nil
  )
  case profile(
    profileId: String,
    fields: [String: Any]
  )
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/ConfigRWStates.kt `WriteContext`
public struct WriteContext {
  public let opId: String
  public let canId: Int?
  public let transport: BoardTransport
  public let wasPolling: Bool
  public let intent: ConfigWriteIntent
  public let appBoardId: String?
  public let fwVersion: String?
  public let refloatBaseVersion: String?
  public var refloatVersion: String?

  public init(
    opId: String,
    canId: Int?,
    transport: BoardTransport,
    wasPolling: Bool,
    intent: ConfigWriteIntent,
    appBoardId: String?,
    fwVersion: String?,
    refloatBaseVersion: String? = nil,
    refloatVersion: String? = nil
  ) {
    self.opId = opId
    self.canId = canId
    self.transport = transport
    self.wasPolling = wasPolling
    self.intent = intent
    self.appBoardId = appBoardId
    self.fwVersion = fwVersion
    self.refloatBaseVersion = refloatBaseVersion
    self.refloatVersion = refloatVersion
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/ConfigRWStates.kt `CachedRefloatSchema`
public struct CachedRefloatSchema: Equatable {
  public let boardId: String
  public let refloatVersion: String
  public let packageSignature: UInt32
  public let schema: RefloatConfigSchema

  public init(
    boardId: String,
    refloatVersion: String,
    packageSignature: UInt32,
    schema: RefloatConfigSchema
  ) {
    self.boardId = boardId
    self.refloatVersion = refloatVersion
    self.packageSignature = packageSignature
    self.schema = schema
  }

  public func matches(refloatVersion: String?, packageSignature: UInt32) -> Bool {
    refloatVersion == self.refloatVersion && packageSignature == self.packageSignature
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/ConfigRWStates.kt `ConfigRWState`
public enum ConfigRWState {
  case idle
  case readCollectingXml(
    ctx: ReadContext,
    xmlBytes: [UInt8],
    expectedXmlLength: Int?,
    nextOffset: Int,
    retried: Bool = false
  )
  case readAwaitingConfig(
    ctx: ReadContext,
    xmlBytes: [UInt8],
    cachedSchema: CachedRefloatSchema? = nil
  )
  case writeCollectingXml(
    ctx: WriteContext,
    xmlBytes: [UInt8],
    expectedXmlLength: Int?,
    nextOffset: Int,
    retried: Bool = false
  )
  case writeAwaitingConfig(
    ctx: WriteContext,
    xmlBytes: [UInt8]
  )
  case writeAwaitingIdle(
    ctx: WriteContext,
    schema: RefloatConfigSchema,
    originalConfig: [UInt8],
    patchedConfig: [UInt8],
    expectedPackageSignature: UInt32,
    minRideStateAtMs: Int64
  )
  case writeAwaitingSetAck(
    ctx: WriteContext,
    schema: RefloatConfigSchema,
    originalConfig: [UInt8],
    patchedConfig: [UInt8],
    expectedPackageSignature: UInt32
  )
  case writeVerifying(
    ctx: WriteContext,
    schema: RefloatConfigSchema,
    originalConfig: [UInt8],
    patchedConfig: [UInt8],
    expectedPackageSignature: UInt32
  )
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/ConfigRWStates.kt `ConfigWritePhaseTag`
public enum ConfigWritePhaseTag: String, Equatable {
  case READING_SCHEMA
  case READING_CONFIG
  case SENDING_WRITE
  case VERIFYING

  public static func of(_ state: ConfigRWState) -> ConfigWritePhaseTag {
    switch state {
    case .writeCollectingXml: return .READING_SCHEMA
    case .writeAwaitingConfig: return .READING_CONFIG
    case .writeAwaitingIdle, .writeAwaitingSetAck: return .SENDING_WRITE
    case .writeVerifying: return .VERIFYING
    default: return .READING_SCHEMA
    }
  }
}
