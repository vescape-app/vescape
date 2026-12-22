package expo.modules.vescapecore

import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.vescapecore.accessory.AccessoryDiscovery
import expo.modules.vescapecore.accessory.AccessorySessionManager
import expo.modules.vescapecore.externalbattery.ExternalBatterySessionManager
import expo.modules.vescapecore.runtime.FrontendOwner
import expo.modules.vescapecore.service.CompanionPresence

/**
 * @parity /modules/vescape-core/ios/VescapeAccessoriesModule.swift
 */
class VescapeAccessoriesModule : VescapeModuleBase() {
  private val companionPresence by lazy {
    CompanionPresence(appCtx, activityProvider = { appContext.currentActivity })
  }

  override fun definition() = ModuleDefinition {
    Name("VescapeAccessories")

    // @parity /modules/vescape-core/ios/VescapeAccessoriesModule.swift `Events`
    // @parity /modules/vescape-core/src/index.ts `VescapeAccessoriesEvents`
    observeEvents(*ACCESSORY_EVENTS) { event ->
      if (event == "onExternalBatteryState") {
        ExternalBatterySessionManager.emitState()
      }
    }

    OnCreate {
      frontendOwner.attach(this@VescapeAccessoriesModule, ::attachCallbacks)
    }

    OnActivityResult { _, result ->
      companionPresence.onActivityResult(result.requestCode, result.resultCode)
    }

    OnDestroy {
      frontendOwner.release(this@VescapeAccessoriesModule) {
        AccessoryDiscovery.emit = null
        AccessoryDiscovery.stopScan()
        AccessoryDiscovery.cancelInspection()
        AccessorySessionManager.emit = null
        AccessorySessionManager.releasePreviews()
        ExternalBatterySessionManager.emit = null
        ExternalBatterySessionManager.releaseScreen()
      }
      teardownBase()
    }

    // @parity /modules/vescape-core/ios/VescapeAccessoriesModule.swift `startAccessoryScan`
    // @parity /modules/vescape-core/src/index.ts `startAccessoryScan`
    Function("startAccessoryScan") { AccessoryDiscovery.startScan(appCtx) }
    Function("stopAccessoryScan") { AccessoryDiscovery.stopScan() }
    Function("cancelAccessoryInspection") { AccessoryDiscovery.cancelInspection() }
    AsyncFunction("inspectAccessory") { deviceId: String, promise: Promise ->
      AccessoryDiscovery.inspect(appCtx, deviceId) { promise.resolve(it) }
    }

    // @parity /modules/vescape-core/ios/VescapeAccessoriesModule.swift `enrollAccessory`
    // @parity /modules/vescape-core/src/index.ts `enrollAccessory`
    AsyncFunction("enrollAccessory") { deviceId: String, promise: Promise ->
      AccessorySessionManager.enroll(appCtx, deviceId) { promise.resolve(it) }
    }
    AsyncFunction("forgetAccessory") { accessoryId: String, promise: Promise ->
      AccessorySessionManager.forget(appCtx, accessoryId) { promise.resolve(it) }
    }
    // @parity /modules/vescape-core/ios/VescapeAccessoriesModule.swift `saveBrakeLightSettings`
    // @parity /modules/vescape-core/src/index.ts `saveBrakeLightSettings`
    AsyncFunction("saveBrakeLightSettings") {
      accessoryId: String, capabilityId: String, sensitivity: Int, parked: String, promise: Promise ->
      AccessorySessionManager.saveBrakeLight(accessoryId, capabilityId, sensitivity, parked) { promise.resolve(it) }
    }
    // @parity /modules/vescape-core/ios/VescapeAccessoriesModule.swift `setAccessoryCapabilityEnabled`
    // @parity /modules/vescape-core/src/index.ts `setAccessoryCapabilityEnabled`
    AsyncFunction("setAccessoryCapabilityEnabled") {
      accessoryId: String, capabilityId: String, enabled: Boolean, promise: Promise ->
      AccessorySessionManager.setCapabilityEnabled(accessoryId, capabilityId, enabled) { promise.resolve(it) }
    }
    // @parity /modules/vescape-core/ios/VescapeAccessoriesModule.swift `setAccessorySamplingRate`
    // @parity /modules/vescape-core/src/index.ts `setAccessorySamplingRate`
    AsyncFunction("setAccessorySamplingRate") {
      accessoryId: String, capabilityId: String, rateHz: Double, promise: Promise ->
      AccessorySessionManager.setSamplingRate(accessoryId, capabilityId, rateHz) { promise.resolve(it) }
    }
    // @parity /modules/vescape-core/ios/VescapeAccessoriesModule.swift `setBrakeLightPreview`
    // @parity /modules/vescape-core/src/index.ts `setBrakeLightPreview`
    AsyncFunction("setBrakeLightPreview") {
      accessoryId: String, capabilityId: String, mode: String?, promise: Promise ->
      AccessorySessionManager.setLightPreview(accessoryId, capabilityId, mode) { promise.resolve(it) }
    }
    Function("getAccessories") { AccessorySessionManager.snapshot() }
    // @parity /modules/vescape-core/ios/VescapeAccessoriesModule.swift `setAccessoryPreview`
    // @parity /modules/vescape-core/src/index.ts `setAccessoryPreview`
    Function("setAccessoryPreview") { accessoryId: String, capabilityId: String, open: Boolean ->
      AccessorySessionManager.setPreview(accessoryId, capabilityId, open)
    }
    AsyncFunction("saveGroundClearanceCalibration") {
      accessoryId: String,
      capabilityId: String,
      nearCm: Double,
      farCm: Double,
      direction: String,
      strengthPercent: Int,
      promise: Promise,
      ->
      AccessorySessionManager.saveGroundClearance(
        accessoryId = accessoryId,
        capabilityId = capabilityId,
        nearCm = nearCm,
        farCm = farCm,
        direction = direction,
        strengthPercent = strengthPercent,
      ) { promise.resolve(it) }
    }
    AsyncFunction("clearGroundClearanceCalibration") {
      accessoryId: String, capabilityId: String, promise: Promise ->
      AccessorySessionManager.clearGroundClearance(accessoryId, capabilityId) { promise.resolve(it) }
    }

    // @parity /modules/vescape-core/ios/VescapeAccessoriesModule.swift `setExternalBatteryScanning`
    // @parity /modules/vescape-core/src/index.ts `setExternalBatteryScanning`
    Function("setExternalBatteryScanning") { scanning: Boolean ->
      ExternalBatterySessionManager.setScanning(scanning)
    }
    Function("setWatchedExternalBatteries") { batteryIds: List<String> ->
      ExternalBatterySessionManager.setWatched(batteryIds.toSet())
    }
    Function("startExternalBatteryCandidate") { deviceId: String, type: String ->
      ExternalBatterySessionManager.startCandidate(deviceId, type)
    }
    Function("stopExternalBatteryCandidate") { ExternalBatterySessionManager.stopCandidate() }
    AsyncFunction("saveExternalBatteryCandidate") { name: String, boardId: String?, promise: Promise ->
      ExternalBatterySessionManager.saveCandidate(name, boardId) { promise.resolve(it) }
    }
    AsyncFunction("linkExternalBatteryCandidate") { batteryId: String, promise: Promise ->
      ExternalBatterySessionManager.linkCandidate(batteryId) { promise.resolve(it) }
    }
    AsyncFunction("updateExternalBattery") { batteryId: String, name: String, boardId: String?, promise: Promise ->
      ExternalBatterySessionManager.update(batteryId, name, boardId) { promise.resolve(it) }
    }
    AsyncFunction("deleteExternalBattery") { batteryId: String, promise: Promise ->
      ExternalBatterySessionManager.delete(batteryId) { promise.resolve(it) }
    }

    AsyncFunction("setCompanionPresenceEnabled") { enabled: Boolean, promise: Promise ->
      companionPresence.setEnabled(enabled, promise)
    }
    AsyncFunction("getCompanionPresenceBoards") Coroutine { ->
      companionPresence.getBoards()
    }
    AsyncFunction("addCompanionPresenceBoard") { boardId: String, promise: Promise ->
      companionPresence.addBoard(boardId, promise)
    }
    AsyncFunction("removeCompanionPresenceBoard") { boardId: String, promise: Promise ->
      companionPresence.removeBoard(boardId, promise)
    }
  }

  private fun attachCallbacks() {
    // @parity /modules/vescape-core/ios/VescapeAccessoriesModule.swift `AccessoryDiscovery`
    AccessoryDiscovery.emit = ::emitIfObserved
    // @parity /modules/vescape-core/ios/VescapeAccessoriesModule.swift `AccessorySessionController`
    AccessorySessionManager.emit = ::emitIfObserved
    // @parity /modules/vescape-core/ios/VescapeAccessoriesModule.swift `ExternalBatterySessionController`
    ExternalBatterySessionManager.emit = ::emitIfObserved
  }

  private companion object {
    val frontendOwner = FrontendOwner()
    val ACCESSORY_EVENTS = arrayOf(
      "onAccessoryDevice",
      "onAccessoryScanError",
      "onAccessoryState",
      "onAccessoryReading",
      "onExternalBatteryDevice",
      "onExternalBatteryScanError",
      "onExternalBatteryState",
    )
  }
}
