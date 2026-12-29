import ExpoModulesCore
import Foundation
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt
public class VescapeConfigModule: VescapeModuleBase, AnyModule {
  private static let frontendOwner = FrontendOwner()
  private static let routerKey = "config"
  private static let configEvents: Set<String> = [
    "onBoardConfigValues",
    "onMotorConfigValues",
    "onBoardConfigChangeNotice",
    "onBoardLights",
  ]

  private let coordinator = BoardSessionController.shared
  private let boardConfigStore = BoardConfigStore.shared
  private let motorConfigStore = MotorConfigStore.shared

  public override func onStartObserving(event: String) {
    switch event {
    case "onBoardConfigValues":
      onMain { self.sendEvent("onBoardConfigValues", ["values": self.coordinator.boardConfigValuesMap()]) }
    case "onMotorConfigValues":
      onMain { self.sendEvent("onMotorConfigValues", ["values": self.coordinator.motorConfigValuesMap()]) }
    case "onBoardLights":
      onMain { self.sendEvent("onBoardLights", self.coordinator.lightsEventBody()) }
    default:
      break
    }
  }

  public func definition() -> ModuleDefinition {
    Name("VescapeConfig")

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `Events`
    // @parity /modules/vescape-core/src/index.ts `VescapeConfigEvents`
    Events(
      "onBoardConfigValues",
      "onMotorConfigValues",
      "onBoardConfigChangeNotice",
      "onBoardLights"
    )

    OnCreate {
      Self.frontendOwner.attach(self) { [weak self] in self?.attachCallbacks() }
    }

    OnDestroy {
      Self.frontendOwner.release(self) {
        SessionEventRouter.shared.unregister(key: Self.routerKey, owner: self)
      }
      self.clearObservedEvents()
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `getBoardConfigValues`
    // @parity /modules/vescape-core/src/index.ts `BoardConfigValues`
    AsyncFunction("getBoardConfigValues") { () -> [String: Any?]? in
      MainActor.assumeIsolated { self.coordinator.boardConfigValuesMap() }
    }.runOnQueue(.main)

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `getLastKnownBoardConfigValues`
    // @parity /modules/vescape-core/src/index.ts `BoardConfigValues`
    AsyncFunction("getLastKnownBoardConfigValues") { (boardId: String) throws -> [String: Any?]? in
      try withStorageRead(operation: "board_config_latest_read", message: "Could not read cached Board Config") {
        try self.boardConfigStore.loadLatest(boardId: boardId)?.toBridgeMap()
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `getBoardConfigSchema`
    // @parity /modules/vescape-core/src/index.ts `BoardConfigSchema`
    AsyncFunction("getBoardConfigSchema") { (schemaHash: String) throws -> [String: Any?]? in
      try withStorageRead(operation: "board_config_schema_read", message: "Could not read cached Board Config Schema") {
        try self.boardConfigStore.loadSchema(schemaHash: schemaHash)?.toBridgeMap()
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `getMotorConfigValues`
    // @parity /modules/vescape-core/src/index.ts `MotorConfigValues`
    AsyncFunction("getMotorConfigValues") { () -> [String: Any?]? in
      MainActor.assumeIsolated { self.coordinator.motorConfigValuesMap() }
    }.runOnQueue(.main)

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `getLastKnownMotorConfigValues`
    // @parity /modules/vescape-core/src/index.ts `MotorConfigValues`
    AsyncFunction("getLastKnownMotorConfigValues") { (boardId: String) throws -> [String: Any?]? in
      try withStorageRead(operation: "motor_config_latest_read", message: "Could not read cached Motor Config") {
        try self.motorConfigStore.loadLatest(boardId: boardId)?.toBridgeMap()
      }
    }

    AsyncFunction("getBoardConfigChangeNotice") { (boardId: String) throws -> [String: Any?]? in
      try withStorageRead(operation: "board_config_notice_read", message: "Could not read Board Config Change Notice") {
        try self.boardConfigStore.loadNotice(boardId: boardId)?.toMap()
      }
    }

    AsyncFunction("dismissBoardConfigChangeNotice") { (boardId: String) throws in
      try withStorageWrite(operation: "board_config_notice_delete", message: "Could not dismiss Board Config Change Notice") {
        try self.boardConfigStore.dismissNotice(boardId: boardId)
      }
      self.emitIfObserved("onBoardConfigChangeNotice", ["notice": nil])
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `setBoardConfigChangeFieldIgnored`
    // @parity /modules/vescape-core/src/index.ts `setBoardConfigChangeFieldIgnored`
    AsyncFunction("setBoardConfigChangeFieldIgnored") { (boardId: String, fieldId: String, ignored: Bool) throws in
      try withStorageWrite(operation: "board_config_ignored_field_write", message: "Could not update ignored Board Config field") {
        try self.boardConfigStore.setFieldIgnored(boardId: boardId, fieldId: fieldId, ignored: ignored)
        AppDataRepository.onDataChanged?(AppDataScope.boards.rawValue)
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `clearIgnoredBoardConfigChangeFields`
    // @parity /modules/vescape-core/src/index.ts `clearIgnoredBoardConfigChangeFields`
    AsyncFunction("clearIgnoredBoardConfigChangeFields") { (boardId: String) throws in
      try withStorageWrite(operation: "board_config_ignored_fields_clear", message: "Could not clear ignored Board Config fields") {
        try self.boardConfigStore.clearIgnoredFields(boardId: boardId)
        AppDataRepository.onDataChanged?(AppDataScope.boards.rawValue)
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `refreshBoardConfigValues`
    // @parity /modules/vescape-core/src/index.ts `refreshBoardConfigValues`
    AsyncFunction("refreshBoardConfigValues") { (promise: Promise) in
      MainActor.assumeIsolated {
        self.coordinator.refreshBoardConfigValues(
          onSuccess: { values in promise.resolve(values) },
          onError: { code, message in promise.reject(code, message) }
        )
      }
    }.runOnQueue(.main)

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `applyBoardConfigChangeset`
    // @parity /modules/vescape-core/src/index.ts `applyBoardConfigChangeset`
    AsyncFunction("applyBoardConfigChangeset") {
      (boardId: String, changes: [String: Any], source: String?, expectedSchemaHash: String?, promise: Promise) in
      let resolvedSource: BoardConfigRevisionSource
      if let source {
        switch source {
        case BoardConfigRevisionSource.app.rawValue: resolvedSource = .app
        case BoardConfigRevisionSource.revert.rawValue: resolvedSource = .revert
        case BoardConfigRevisionSource.import.rawValue: resolvedSource = .import
        default:
          promise.reject(RefloatConfigErrorCode.CONFIG_VALUE_INVALID.rawValue, "Invalid revision source: \(source)")
          return
        }
      } else {
        resolvedSource = .app
      }
      MainActor.assumeIsolated {
        self.coordinator.applyBoardConfigChangeset(
          boardId: boardId,
          changes: changes,
          source: resolvedSource,
          expectedSchemaHash: expectedSchemaHash,
          onSuccess: { snapshot in promise.resolve(snapshot) },
          onError: { code, message in promise.reject(code, message) }
        )
      }
    }.runOnQueue(.main)

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `getBoardConfigRevisions`
    // @parity /modules/vescape-core/src/index.ts `getBoardConfigRevisions`
    AsyncFunction("getBoardConfigRevisions") { (boardId: String, limit: Int?) throws -> [[String: Any?]] in
      try withStorageRead(operation: "board_config_revisions_read", message: "Could not read Board Config Revisions") {
        let revisions = try self.boardConfigStore.loadRevisions(
          boardId: boardId,
          limit: limit ?? BoardConfigStore.defaultRevisionsLimit
        )
        return revisions.map { $0.toBridgeMap() }
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `planBoardConfigRevert`
    // @parity /modules/vescape-core/src/index.ts `planBoardConfigRevert`
    AsyncFunction("planBoardConfigRevert") { (boardId: String, revisionId: Double) async throws -> [String: Any?] in
      try RecordingStorageFailure.requireAvailable()
      let current = await MainActor.run { self.coordinator.currentBoardConfigValues() }
      do {
        let plan = try self.boardConfigStore.planRevert(
          boardId: boardId,
          current: current,
          revisionId: Int64(revisionId)
        )
        return plan.toBridgeMap()
      } catch let error as RefloatConfigEncodeException {
        throw codedException(error.code.rawValue, error.message, cause: error)
      } catch {
        RecordingStorageFailure.reportRead(operation: "board_config_revert_plan", error: error)
        throw codedException("APP_STORAGE_READ_FAILED", error.localizedDescription, cause: error)
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `exportBoardConfigXml`
    // @parity /modules/vescape-core/src/index.ts `exportBoardConfigXml`
    AsyncFunction("exportBoardConfigXml") { (boardId: String) async throws -> String in
      let current = await MainActor.run { self.coordinator.currentBoardConfigValues() }
      guard let current, current.freshness == .fresh, current.boardId == boardId, let writeBase = current.writeBase else {
        throw codedException(
          RefloatConfigErrorCode.BOARD_NOT_CONNECTED.rawValue,
          "Connect to this board to export its config"
        )
      }
      return BoardConfigXmlCodec.exportXml(schema: writeBase.schema, rawConfig: writeBase.rawConfig)
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `planBoardConfigXmlImport`
    // @parity /modules/vescape-core/src/index.ts `planBoardConfigXmlImport`
    AsyncFunction("planBoardConfigXmlImport") { (boardId: String, xml: String) async throws -> [String: Any?] in
      let current = await MainActor.run { self.coordinator.currentBoardConfigValues() }
      guard let current, current.freshness == .fresh, current.boardId == boardId, let writeBase = current.writeBase else {
        throw codedException(
          RefloatConfigErrorCode.BOARD_NOT_CONNECTED.rawValue,
          "Connect to this board to import a config"
        )
      }
      do {
        let plan = try BoardConfigXmlCodec.planImport(
          boardId: boardId,
          currentSchema: writeBase.schema,
          currentRawConfig: writeBase.rawConfig,
          xml: xml
        )
        return plan.toBridgeMap()
      } catch let error as RefloatConfigEncodeException {
        throw codedException(error.code.rawValue, error.message, cause: error)
      } catch {
        throw codedException(RefloatConfigErrorCode.INVALID_CONFIG_XML.rawValue, error.localizedDescription, cause: error)
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `getRemoteTiltState`
    // @parity /modules/vescape-core/src/index.ts `getRemoteTiltState`
    AsyncFunction("getRemoteTiltState") { () -> [String: Any?]? in
      MainActor.assumeIsolated { self.coordinator.remoteTiltState() }
    }.runOnQueue(.main)

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `setRemoteTilt`
    // @parity /modules/vescape-core/src/index.ts `setRemoteTilt`
    AsyncFunction("setRemoteTilt") { (value: Int) -> Bool in
      MainActor.assumeIsolated { self.coordinator.setRemoteTilt(value: value) }
    }.runOnQueue(.main)

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `lockRemoteTilt`
    // @parity /modules/vescape-core/src/index.ts `lockRemoteTilt`
    AsyncFunction("lockRemoteTilt") { (value: Int) -> Bool in
      MainActor.assumeIsolated { self.coordinator.lockRemoteTilt(value: value) }
    }.runOnQueue(.main)

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `releaseRemoteTilt`
    // @parity /modules/vescape-core/src/index.ts `releaseRemoteTilt`
    AsyncFunction("releaseRemoteTilt") { (value: Int, durationMs: Int) -> Bool in
      MainActor.assumeIsolated { self.coordinator.releaseRemoteTilt(value: value, durationMs: Int64(durationMs)) }
    }.runOnQueue(.main)

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `releaseRemoteTiltOverDistance`
    // @parity /modules/vescape-core/src/index.ts `releaseRemoteTiltOverDistance`
    AsyncFunction("releaseRemoteTiltOverDistance") { (value: Int, distanceM: Double) -> Bool in
      MainActor.assumeIsolated {
        self.coordinator.releaseRemoteTiltOverDistance(value: value, distanceM: distanceM)
      }
    }.runOnQueue(.main)

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `stopRemoteTilt`
    // @parity /modules/vescape-core/src/index.ts `stopRemoteTilt`
    AsyncFunction("stopRemoteTilt") { () -> Bool in
      MainActor.assumeIsolated { self.coordinator.stopRemoteTilt() }
    }.runOnQueue(.main)

    AsyncFunction("setBoardLights") { (enabled: Bool, headlightsEnabled: Bool) -> Bool in
      MainActor.assumeIsolated { self.coordinator.setBoardLights(enabled: enabled, headlightsEnabled: headlightsEnabled) }
    }.runOnQueue(.main)

    AsyncFunction("startBoardMove") { (input: Int) -> Bool in
      MainActor.assumeIsolated { self.coordinator.startBoardMove(input: input) }
    }.runOnQueue(.main)

    AsyncFunction("stopBoardMove") { () -> Bool in
      MainActor.assumeIsolated { self.coordinator.stopBoardMove() }
    }.runOnQueue(.main)

    AsyncFunction("getTuneProfiles") { (boardId: String, refloatBaseVersion: String?) throws -> [[String: Any?]] in
      try withTuneStorageRead(operation: "tune_profiles_read") {
        try TuneProfileStore.shared.getTuneProfiles(boardId, refloatBaseVersion: refloatBaseVersion)
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `ensureDefaultTuneProfile`
    // @parity /modules/vescape-core/src/index.ts `ensureDefaultTuneProfile`
    AsyncFunction("ensureDefaultTuneProfile") { (boardId: String, refloatBaseVersion: String) throws -> [String: Any?]? in
      try withTuneStorageWrite(operation: "tune_profile_create") {
        try TuneProfileStore.shared.ensureDefaultTuneProfile(boardId, refloatBaseVersion: refloatBaseVersion)
      }
    }

    AsyncFunction("getTuneProfile") { (profileId: String) throws -> [String: Any?]? in
      try withTuneStorageRead(operation: "tune_profile_read") {
        try TuneProfileStore.shared.getTuneProfile(profileId)
      }
    }

    AsyncFunction("createProfile") {
      (boardId: String, name: String, icon: String, color: String, fields: [String: Any], refloatBaseVersion: String) throws -> [String: Any?] in
      try withTuneStorageWrite(operation: "tune_profile_create") {
        try TuneProfileStore.shared.createProfile(
          boardId: boardId,
          name: name,
          icon: icon,
          color: color,
          fields: fields,
          refloatBaseVersion: refloatBaseVersion
        )
      }
    }

    AsyncFunction("renameProfile") { (profileId: String, name: String, icon: String, color: String) throws -> [String: Any?] in
      try withTuneStorageWrite(operation: "tune_profile_rename") {
        try TuneProfileStore.shared.renameProfile(profileId: profileId, name: name, icon: icon, color: color)
      }
    }

    AsyncFunction("deleteProfile") { (profileId: String) throws in
      try withTuneStorageWrite(operation: "tune_profile_delete") {
        try TuneProfileStore.shared.deleteProfile(profileId: profileId)
      }
    }

    AsyncFunction("copyProfileToBoard") { (profileId: String, targetBoardId: String, newName: String) throws -> [String: Any?] in
      try withTuneStorageWrite(operation: "tune_profile_copy") {
        try TuneProfileStore.shared.copyProfileToBoard(
          profileId: profileId,
          targetBoardId: targetBoardId,
          newName: newName
        )
      }
    }

    AsyncFunction("saveProfile") { (profileId: String, fields: [String: Any]) throws -> [String: Any?] in
      try withTuneStorageWrite(operation: "tune_profile_save") {
        try TuneProfileStore.shared.saveProfile(profileId: profileId, fields: fields)
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeConfigModule.kt `pushProfileToBoard`
    // @parity /modules/vescape-core/src/index.ts `pushProfileToBoard`
    AsyncFunction("pushProfileToBoard") { (profileId: String, promise: Promise) in
      try RecordingStorageFailure.requireAvailable()
      MainActor.assumeIsolated {
        self.coordinator.pushProfileToBoard(
          profileId: profileId,
          onSuccess: { snapshot in promise.resolve(snapshot) },
          onError: { code, message in promise.reject(code, message) }
        )
      }
    }.runOnQueue(.main)
  }

  private func attachCallbacks() {
    SessionEventRouter.shared.register(key: Self.routerKey, owner: self, events: Self.configEvents) {
      [weak self] name, body in
      self?.emitIfObserved(name, body)
    }
  }
}
