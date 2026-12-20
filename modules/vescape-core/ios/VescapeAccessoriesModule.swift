import ExpoModulesCore
import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeAccessoriesModule.kt
public class VescapeAccessoriesModule: VescapeModuleBase, AnyModule {
  private static let frontendOwner = FrontendOwner()

  public override func onStartObserving(event: String) {
    if event == "onExternalBatteryState" {
      ExternalBatterySessionController.shared.emitState()
    }
  }

  public func definition() -> ModuleDefinition {
    Name("VescapeAccessories")

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeAccessoriesModule.kt `Events`
    // @parity /modules/vescape-core/src/index.ts `VescapeAccessoriesEvents`
    Events(
      "onAccessoryDevice",
      "onAccessoryScanError",
      "onAccessoryState",
      "onAccessoryReading",
      "onExternalBatteryDevice",
      "onExternalBatteryScanError",
      "onExternalBatteryState"
    )

    OnCreate {
      Self.frontendOwner.attach(self) { [weak self] in self?.attachCallbacks() }
    }

    OnDestroy {
      Self.frontendOwner.release(self) {
        AccessoryDiscovery.shared.emit = nil
        AccessoryDiscovery.shared.stopScan()
        AccessoryDiscovery.shared.cancelInspection()
        AccessorySessionController.shared.emit = nil
        AccessorySessionController.shared.releasePreviews()
        ExternalBatterySessionController.shared.setEmit(nil)
        ExternalBatterySessionController.shared.releaseScreen()
      }
      self.clearObservedEvents()
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeAccessoriesModule.kt `startAccessoryScan`
    // @parity /modules/vescape-core/src/index.ts `startAccessoryScan`
    Function("startAccessoryScan") { AccessoryDiscovery.shared.startScan() }
    Function("stopAccessoryScan") { AccessoryDiscovery.shared.stopScan() }
    Function("cancelAccessoryInspection") { AccessoryDiscovery.shared.cancelInspection() }
    AsyncFunction("inspectAccessory") { (deviceId: String, promise: Promise) in
      AccessoryDiscovery.shared.inspect(deviceId: deviceId) { promise.resolve($0) }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeAccessoriesModule.kt `enrollAccessory`
    // @parity /modules/vescape-core/src/index.ts `enrollAccessory`
    AsyncFunction("enrollAccessory") { (deviceId: String, promise: Promise) in
      AccessorySessionController.shared.enroll(deviceId: deviceId) { promise.resolve($0) }
    }
    AsyncFunction("forgetAccessory") { (accessoryId: String, promise: Promise) in
      AccessorySessionController.shared.forget(accessoryId: accessoryId) { promise.resolve($0) }
    }
    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeAccessoriesModule.kt `saveBrakeLightSettings`
    // @parity /modules/vescape-core/src/index.ts `saveBrakeLightSettings`
    AsyncFunction("saveBrakeLightSettings") {
      (accessoryId: String, capabilityId: String, sensitivity: Int, parked: String, promise: Promise) in
      AccessorySessionController.shared.saveBrakeLight(
        accessoryId: accessoryId,
        capabilityId: capabilityId,
        sensitivity: sensitivity,
        parked: parked
      ) { promise.resolve($0) }
    }
    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeAccessoriesModule.kt `setAccessoryCapabilityEnabled`
    // @parity /modules/vescape-core/src/index.ts `setAccessoryCapabilityEnabled`
    AsyncFunction("setAccessoryCapabilityEnabled") {
      (accessoryId: String, capabilityId: String, enabled: Bool, promise: Promise) in
      AccessorySessionController.shared.setCapabilityEnabled(
        accessoryId: accessoryId,
        capabilityId: capabilityId,
        enabled: enabled
      ) { promise.resolve($0) }
    }
    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeAccessoriesModule.kt `setAccessorySamplingRate`
    // @parity /modules/vescape-core/src/index.ts `setAccessorySamplingRate`
    AsyncFunction("setAccessorySamplingRate") {
      (accessoryId: String, capabilityId: String, rateHz: Double, promise: Promise) in
      AccessorySessionController.shared.setSamplingRate(
        accessoryId: accessoryId,
        capabilityId: capabilityId,
        rateHz: rateHz
      ) { promise.resolve($0) }
    }
    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeAccessoriesModule.kt `setBrakeLightPreview`
    // @parity /modules/vescape-core/src/index.ts `setBrakeLightPreview`
    AsyncFunction("setBrakeLightPreview") {
      (accessoryId: String, capabilityId: String, mode: String?, promise: Promise) in
      AccessorySessionController.shared.setLightPreview(
        accessoryId: accessoryId,
        capabilityId: capabilityId,
        mode: mode
      ) { promise.resolve($0) }
    }
    Function("getAccessories") { AccessorySessionController.shared.snapshot() }
    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeAccessoriesModule.kt `setAccessoryPreview`
    // @parity /modules/vescape-core/src/index.ts `setAccessoryPreview`
    Function("setAccessoryPreview") { (accessoryId: String, capabilityId: String, open: Bool) in
      AccessorySessionController.shared.setPreview(
        accessoryId: accessoryId,
        capabilityId: capabilityId,
        open: open
      )
    }
    AsyncFunction("saveGroundClearanceCalibration") {
      (
        accessoryId: String, capabilityId: String, nearCm: Double, farCm: Double, direction: String,
        strengthPercent: Int, promise: Promise
      ) in
      AccessorySessionController.shared.saveGroundClearance(
        accessoryId: accessoryId,
        capabilityId: capabilityId,
        nearCm: nearCm,
        farCm: farCm,
        direction: direction,
        strengthPercent: strengthPercent
      ) { promise.resolve($0) }
    }
    AsyncFunction("clearGroundClearanceCalibration") {
      (accessoryId: String, capabilityId: String, promise: Promise) in
      AccessorySessionController.shared.clearGroundClearance(
        accessoryId: accessoryId,
        capabilityId: capabilityId
      ) { promise.resolve($0) }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeAccessoriesModule.kt `setExternalBatteryScanning`
    // @parity /modules/vescape-core/src/index.ts `setExternalBatteryScanning`
    Function("setExternalBatteryScanning") { (scanning: Bool) in
      ExternalBatterySessionController.shared.setScanning(scanning)
    }
    Function("setWatchedExternalBatteries") { (batteryIds: [String]) in
      ExternalBatterySessionController.shared.setWatched(Set(batteryIds))
    }
    Function("startExternalBatteryCandidate") { (deviceId: String, type: String) in
      ExternalBatterySessionController.shared.startCandidate(deviceId: deviceId, typeId: type)
    }
    Function("stopExternalBatteryCandidate") {
      ExternalBatterySessionController.shared.stopCandidate()
    }
    AsyncFunction("saveExternalBatteryCandidate") { (name: String, boardId: String?, promise: Promise) in
      ExternalBatterySessionController.shared.saveCandidate(name: name, boardId: boardId) { promise.resolve($0) }
    }
    AsyncFunction("linkExternalBatteryCandidate") { (batteryId: String, promise: Promise) in
      ExternalBatterySessionController.shared.linkCandidate(batteryId: batteryId) { promise.resolve($0) }
    }
    AsyncFunction("updateExternalBattery") { (batteryId: String, name: String, boardId: String?, promise: Promise) in
      ExternalBatterySessionController.shared.update(batteryId: batteryId, name: name, boardId: boardId) {
        promise.resolve($0)
      }
    }
    AsyncFunction("deleteExternalBattery") { (batteryId: String, promise: Promise) in
      ExternalBatterySessionController.shared.delete(batteryId: batteryId) { promise.resolve($0) }
    }

    // @platform-diff Companion presence is Android-only.
    AsyncFunction("setCompanionPresenceEnabled") { (_: Bool) throws in
      throw codedException("UNSUPPORTED_PLATFORM", "Companion presence is Android-only")
    }
    AsyncFunction("getCompanionPresenceBoards") { () -> [[String: String]] in
      []
    }
    AsyncFunction("addCompanionPresenceBoard") { (_: String) throws in
      throw codedException("UNSUPPORTED_PLATFORM", "Companion presence is Android-only")
    }
    AsyncFunction("removeCompanionPresenceBoard") { (_: String) throws in
      throw codedException("UNSUPPORTED_PLATFORM", "Companion presence is Android-only")
    }
  }

  private func attachCallbacks() {
    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeAccessoriesModule.kt `AccessoryDiscovery`
    AccessoryDiscovery.shared.emit = { [weak self] name, body in
      self?.emitIfObserved(name, body)
    }
    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeAccessoriesModule.kt `AccessorySessionManager`
    AccessorySessionController.shared.emit = { [weak self] name, body in
      self?.emitIfObserved(name, body)
    }
    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeAccessoriesModule.kt `ExternalBatterySessionManager`
    ExternalBatterySessionController.shared.setEmit { [weak self] name, body in
      self?.emitIfObserved(name, body)
    }
  }
}
