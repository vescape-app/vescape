package expo.modules.vescapecore

import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.ModuleDefinition
import app.vescape.core.config.BoardConfigFreshness
import app.vescape.core.config.BoardConfigRevisionSource
import app.vescape.core.config.BoardConfigXmlCodec
import app.vescape.core.config.RefloatConfigEncodeException
import app.vescape.core.config.RefloatConfigErrorCode
import expo.modules.vescapecore.recording.RecordingStorageFailure
import expo.modules.vescapecore.runtime.SessionEventRouter
import expo.modules.vescapecore.service.BoardSessionHost
import expo.modules.vescapecore.telemetry.AppDataRepository
import expo.modules.vescapecore.telemetry.ConfigPersistence
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * @parity /modules/vescape-core/ios/VescapeConfigModule.swift
 */
class VescapeConfigModule : VescapeModuleBase() {
  override fun definition() = ModuleDefinition {
    Name("VescapeConfig")

    // @parity /modules/vescape-core/ios/VescapeConfigModule.swift `Events`
    // @parity /modules/vescape-core/src/index.ts `VescapeConfigEvents`
    observeEvents(*CONFIG_EVENTS) { event ->
      when (event) {
        "onBoardConfigValues" -> mainHandler.post {
          sendEvent("onBoardConfigValues", mapOf("values" to BoardSessionHost.getBoardConfigValues()))
        }
        "onMotorConfigValues" -> mainHandler.post {
          sendEvent("onMotorConfigValues", mapOf("values" to BoardSessionHost.getMotorConfigValues()))
        }
        "onBoardLights" -> mainHandler.post {
          sendEvent("onBoardLights", BoardSessionHost.lightsEventBody())
        }
      }
    }

    OnCreate {
      SessionEventRouter.shared.register(ROUTER_KEY, this@VescapeConfigModule, CONFIG_EVENTS.toSet(), ::emitIfObserved)
    }

    OnDestroy {
      SessionEventRouter.shared.unregister(ROUTER_KEY, this@VescapeConfigModule)
      teardownBase()
    }

    // @parity /modules/vescape-core/ios/VescapeConfigModule.swift `getBoardConfigValues`
    // @parity /modules/vescape-core/src/index.ts `BoardConfigValues`
    AsyncFunction("getBoardConfigValues") {
      BoardSessionHost.getBoardConfigValues()
    }.runOnQueue(Queues.MAIN)

    // @parity /modules/vescape-core/ios/VescapeConfigModule.swift `getLastKnownBoardConfigValues`
    // @parity /modules/vescape-core/src/index.ts `BoardConfigValues`
    AsyncFunction("getLastKnownBoardConfigValues") Coroutine { boardId: String ->
      withStorageRead("board_config_latest_read", message = "Could not read cached Board Config") {
        AppDataRepository.get(appCtx).getLatestBoardConfigValues(boardId)?.toBridgeMap()
      }
    }

    // @parity /modules/vescape-core/ios/VescapeConfigModule.swift `getBoardConfigSchema`
    // @parity /modules/vescape-core/src/index.ts `BoardConfigSchema`
    AsyncFunction("getBoardConfigSchema") Coroutine { schemaHash: String ->
      withStorageRead("board_config_schema_read", message = "Could not read cached Board Config Schema") {
        AppDataRepository.get(appCtx).getBoardConfigSchema(schemaHash)?.toBridgeMap()
      }
    }

    // @parity /modules/vescape-core/ios/VescapeConfigModule.swift `getMotorConfigValues`
    // @parity /modules/vescape-core/src/index.ts `MotorConfigValues`
    AsyncFunction("getMotorConfigValues") {
      BoardSessionHost.getMotorConfigValues()
    }

    // @parity /modules/vescape-core/ios/VescapeConfigModule.swift `getLastKnownMotorConfigValues`
    // @parity /modules/vescape-core/src/index.ts `MotorConfigValues`
    AsyncFunction("getLastKnownMotorConfigValues") Coroutine { boardId: String ->
      withStorageRead("motor_config_latest_read", message = "Could not read cached Motor Config") {
        AppDataRepository.get(appCtx).getLatestMotorConfigValues(boardId)?.toBridgeMap()
      }
    }

    AsyncFunction("getBoardConfigChangeNotice") Coroutine { boardId: String ->
      withStorageRead("board_config_notice_read", message = "Could not read Board Config Change Notice") {
        AppDataRepository.get(appCtx).getBoardConfigChangeNotice(boardId)?.toMap()
      }
    }

    AsyncFunction("dismissBoardConfigChangeNotice") Coroutine { boardId: String ->
      withStorageWrite("board_config_notice_delete", message = "Could not dismiss Board Config Change Notice") {
        AppDataRepository.get(appCtx).dismissBoardConfigChangeNotice(boardId)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeConfigModule.swift `setBoardConfigChangeFieldIgnored`
    // @parity /modules/vescape-core/src/index.ts `setBoardConfigChangeFieldIgnored`
    AsyncFunction("setBoardConfigChangeFieldIgnored") Coroutine { boardId: String, fieldId: String, ignored: Boolean ->
      withStorageWrite("board_config_ignored_field_write", message = "Could not update ignored Board Config field") {
        AppDataRepository.get(appCtx).setBoardConfigChangeFieldIgnored(boardId, fieldId, ignored)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeConfigModule.swift `clearIgnoredBoardConfigChangeFields`
    // @parity /modules/vescape-core/src/index.ts `clearIgnoredBoardConfigChangeFields`
    AsyncFunction("clearIgnoredBoardConfigChangeFields") Coroutine { boardId: String ->
      withStorageWrite("board_config_ignored_fields_clear", message = "Could not clear ignored Board Config fields") {
        AppDataRepository.get(appCtx).clearIgnoredBoardConfigChangeFields(boardId)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeConfigModule.swift `refreshBoardConfigValues`
    // @parity /modules/vescape-core/src/index.ts `refreshBoardConfigValues`
    AsyncFunction("refreshBoardConfigValues") { promise: Promise ->
      BoardSessionHost.refreshBoardConfigValues(
        onSuccess = { values -> promise.resolve(values) },
        onError = { code, message -> promise.reject(code, message, null) },
      )
    }.runOnQueue(Queues.MAIN)

    // @parity /modules/vescape-core/ios/VescapeConfigModule.swift `applyBoardConfigChangeset`
    // @parity /modules/vescape-core/src/index.ts `applyBoardConfigChangeset`
    AsyncFunction("applyBoardConfigChangeset") {
      boardId: String,
      changes: Map<String, Any?>,
      source: String?,
      expectedSchemaHash: String?,
      promise: Promise,
      ->
      val resolvedSource = when (source) {
        null -> BoardConfigRevisionSource.APP
        BoardConfigRevisionSource.APP.wire -> BoardConfigRevisionSource.APP
        BoardConfigRevisionSource.REVERT.wire -> BoardConfigRevisionSource.REVERT
        BoardConfigRevisionSource.IMPORT.wire -> BoardConfigRevisionSource.IMPORT
        else -> {
          promise.reject(RefloatConfigErrorCode.CONFIG_VALUE_INVALID.name, "Invalid revision source: $source", null)
          return@AsyncFunction
        }
      }
      BoardSessionHost.applyBoardConfigChangeset(
        boardId,
        changes,
        onSuccess = { snapshot -> promise.resolve(snapshot) },
        onError = { code, message -> promise.reject(code, message, null) },
        source = resolvedSource,
        expectedSchemaHash = expectedSchemaHash,
      )
    }.runOnQueue(Queues.MAIN)

    // @parity /modules/vescape-core/ios/VescapeConfigModule.swift `getBoardConfigRevisions`
    // @parity /modules/vescape-core/src/index.ts `getBoardConfigRevisions`
    AsyncFunction("getBoardConfigRevisions") Coroutine { boardId: String, limit: Int? ->
      withStorageRead("board_config_revisions_read", message = "Could not read Board Config Revisions") {
        AppDataRepository.get(appCtx)
          .getBoardConfigRevisions(boardId, limit ?: ConfigPersistence.DEFAULT_REVISIONS_LIMIT)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeConfigModule.swift `planBoardConfigRevert`
    // @parity /modules/vescape-core/src/index.ts `planBoardConfigRevert`
    AsyncFunction("planBoardConfigRevert") Coroutine { boardId: String, revisionId: Double ->
      RecordingStorageFailure.requireAvailable()
      val current = withContext(Dispatchers.Main) { BoardSessionHost.currentBoardConfigValues() }
      try {
        AppDataRepository.get(appCtx).planBoardConfigRevert(boardId, current, revisionId.toLong())
      } catch (error: CancellationException) {
        throw error
      } catch (error: RefloatConfigEncodeException) {
        throw CodedException(error.code.name, error.message, error)
      } catch (error: Throwable) {
        RecordingStorageFailure.reportRead("board_config_revert_plan", error)
        throw CodedException("APP_STORAGE_READ_FAILED", error.message ?: "Could not plan board config revert", error)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeConfigModule.swift `exportBoardConfigXml`
    // @parity /modules/vescape-core/src/index.ts `exportBoardConfigXml`
    AsyncFunction("exportBoardConfigXml") Coroutine { boardId: String ->
      val current = withContext(Dispatchers.Main) { BoardSessionHost.currentBoardConfigValues() }
      val writeBase = current?.takeIf {
        it.freshness == BoardConfigFreshness.FRESH && it.boardId == boardId
      }?.writeBase
        ?: throw CodedException(
          RefloatConfigErrorCode.BOARD_NOT_CONNECTED.name,
          "Connect to this board to export its config",
          null,
        )
      try {
        BoardConfigXmlCodec.exportXml(writeBase.schema, writeBase.rawConfig)
      } catch (error: RefloatConfigEncodeException) {
        throw CodedException(error.code.name, error.message, error)
      } catch (error: Throwable) {
        throw CodedException(
          RefloatConfigErrorCode.CONFIG_ENCODE_FAILED.name,
          error.message ?: "Board configuration XML could not be exported",
          error,
        )
      }
    }

    // @parity /modules/vescape-core/ios/VescapeConfigModule.swift `planBoardConfigXmlImport`
    // @parity /modules/vescape-core/src/index.ts `planBoardConfigXmlImport`
    AsyncFunction("planBoardConfigXmlImport") Coroutine { boardId: String, xml: String ->
      val current = withContext(Dispatchers.Main) { BoardSessionHost.currentBoardConfigValues() }
      val writeBase = current?.takeIf {
        it.freshness == BoardConfigFreshness.FRESH && it.boardId == boardId
      }?.writeBase
        ?: throw CodedException(
          RefloatConfigErrorCode.BOARD_NOT_CONNECTED.name,
          "Connect to this board to import a config",
          null,
        )
      try {
        BoardConfigXmlCodec.planImport(boardId, writeBase.schema, writeBase.rawConfig, xml).toBridgeMap()
      } catch (error: RefloatConfigEncodeException) {
        throw CodedException(error.code.name, error.message, error)
      } catch (error: CancellationException) {
        throw error
      } catch (error: Throwable) {
        throw CodedException(
          RefloatConfigErrorCode.INVALID_CONFIG_XML.name,
          error.message ?: "Board configuration XML could not be parsed",
          error,
        )
      }
    }

    // @parity /modules/vescape-core/ios/VescapeConfigModule.swift `getRemoteTiltState`
    // @parity /modules/vescape-core/src/index.ts `getRemoteTiltState`
    AsyncFunction("getRemoteTiltState") {
      BoardSessionHost.currentRemoteTiltState()
    }.runOnQueue(Queues.MAIN)

    // @parity /modules/vescape-core/ios/VescapeConfigModule.swift `setRemoteTilt`
    // @parity /modules/vescape-core/src/index.ts `setRemoteTilt`
    AsyncFunction("setRemoteTilt") { value: Int ->
      BoardSessionHost.setRemoteTilt(value)
    }.runOnQueue(Queues.MAIN)

    // @parity /modules/vescape-core/ios/VescapeConfigModule.swift `lockRemoteTilt`
    // @parity /modules/vescape-core/src/index.ts `lockRemoteTilt`
    AsyncFunction("lockRemoteTilt") { value: Int ->
      BoardSessionHost.lockRemoteTilt(value)
    }.runOnQueue(Queues.MAIN)

    // @parity /modules/vescape-core/ios/VescapeConfigModule.swift `releaseRemoteTilt`
    // @parity /modules/vescape-core/src/index.ts `releaseRemoteTilt`
    AsyncFunction("releaseRemoteTilt") { value: Int, durationMs: Int ->
      BoardSessionHost.releaseRemoteTilt(value, durationMs.toLong())
    }.runOnQueue(Queues.MAIN)

    // @parity /modules/vescape-core/ios/VescapeConfigModule.swift `releaseRemoteTiltOverDistance`
    // @parity /modules/vescape-core/src/index.ts `releaseRemoteTiltOverDistance`
    AsyncFunction("releaseRemoteTiltOverDistance") { value: Int, distanceM: Double ->
      BoardSessionHost.releaseRemoteTiltOverDistance(value, distanceM)
    }.runOnQueue(Queues.MAIN)

    // @parity /modules/vescape-core/ios/VescapeConfigModule.swift `stopRemoteTilt`
    // @parity /modules/vescape-core/src/index.ts `stopRemoteTilt`
    AsyncFunction("stopRemoteTilt") {
      BoardSessionHost.stopRemoteTilt()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setBoardLights") { enabled: Boolean, headlightsEnabled: Boolean ->
      BoardSessionHost.setBoardLights(enabled, headlightsEnabled)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("startBoardMove") { input: Int ->
      BoardSessionHost.startBoardMove(input)
    }

    AsyncFunction("stopBoardMove") {
      BoardSessionHost.stopBoardMove()
    }

    AsyncFunction("getTuneProfiles") Coroutine { boardId: String, refloatBaseVersion: String? ->
      withTuneStorageRead("tune_profiles_read") {
        AppDataRepository.get(appCtx).getTuneProfiles(boardId, refloatBaseVersion)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeConfigModule.swift `ensureDefaultTuneProfile`
    // @parity /modules/vescape-core/src/index.ts `ensureDefaultTuneProfile`
    AsyncFunction("ensureDefaultTuneProfile") Coroutine { boardId: String, refloatBaseVersion: String ->
      withTuneStorageWrite("tune_profile_create") {
        AppDataRepository.get(appCtx).ensureDefaultTuneProfile(boardId, refloatBaseVersion)
      }
    }

    AsyncFunction("getTuneProfile") Coroutine { profileId: String ->
      withTuneStorageRead("tune_profile_read") {
        AppDataRepository.get(appCtx).getTuneProfile(profileId)
      }
    }

    AsyncFunction("createProfile") Coroutine {
      boardId: String,
      name: String,
      icon: String,
      color: String,
      fields: Map<String, Any?>,
      refloatBaseVersion: String,
      ->
      withTuneStorageWrite("tune_profile_create") {
        AppDataRepository.get(appCtx).createProfile(boardId, name, icon, color, fields, refloatBaseVersion)
      }
    }

    AsyncFunction("renameProfile") Coroutine { profileId: String, name: String, icon: String, color: String ->
      withTuneStorageWrite("tune_profile_rename") {
        AppDataRepository.get(appCtx).renameProfile(profileId, name, icon, color)
      }
    }

    AsyncFunction("deleteProfile") Coroutine { profileId: String ->
      withTuneStorageWrite("tune_profile_delete") {
        AppDataRepository.get(appCtx).deleteProfile(profileId)
      }
    }

    AsyncFunction("copyProfileToBoard") Coroutine { profileId: String, targetBoardId: String, newName: String ->
      withTuneStorageWrite("tune_profile_copy") {
        AppDataRepository.get(appCtx).copyProfileToBoard(profileId, targetBoardId, newName)
      }
    }

    AsyncFunction("saveProfile") Coroutine { profileId: String, fields: Map<String, Any?> ->
      withTuneStorageWrite("tune_profile_save") {
        AppDataRepository.get(appCtx).saveProfile(profileId, fields)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeConfigModule.swift `pushProfileToBoard`
    // @parity /modules/vescape-core/src/index.ts `pushProfileToBoard`
    AsyncFunction("pushProfileToBoard") { profileId: String, promise: Promise ->
      RecordingStorageFailure.requireAvailable()
      BoardSessionHost.pushProfileToBoard(
        profileId,
        onSuccess = { snapshot -> promise.resolve(snapshot) },
        onError = { code, message -> promise.reject(code, message, null) },
      )
    }.runOnQueue(Queues.MAIN)
  }

  private companion object {
    const val ROUTER_KEY = "config"
    val CONFIG_EVENTS = arrayOf(
      "onBoardConfigValues",
      "onMotorConfigValues",
      "onBoardConfigChangeNotice",
      "onBoardLights",
    )
  }
}
