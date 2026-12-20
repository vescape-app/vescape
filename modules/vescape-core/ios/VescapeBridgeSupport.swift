import ExpoModulesCore
import Foundation
import os

struct AnyBridgeValue: Convertible {
  let rawValue: Any?

  static func convert(from value: Any?, appContext: AppContext) throws -> AnyBridgeValue {
    AnyBridgeValue(rawValue: value is NSNull ? nil : value)
  }
}

func codedException(_ code: String, _ message: String, cause: Error? = nil) -> Exception {
  let exception = Exception(name: code, description: message, code: code)
  return cause.map { exception.causedBy($0) } ?? exception
}

extension Promise {
  func reject(_ code: String, _ message: String, cause: Error) {
    reject(codedException(code, message, cause: cause))
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeBridgeSupport.kt `VescapeModuleBase`
open class VescapeModuleBase: BaseModule {
  private let observedEvents = OSAllocatedUnfairLock(initialState: Set<String>())

  open override func didStartListening(event: String) {
    observedEvents.withLock { _ = $0.insert(event) }
    onStartObserving(event: event)
  }

  open override func didStopListening(event: String) {
    observedEvents.withLock { _ = $0.remove(event) }
    onStopObserving(event: event)
  }

  open func onStartObserving(event: String) {}

  open func onStopObserving(event: String) {}

  func clearObservedEvents() {
    observedEvents.withLock { $0.removeAll() }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeBridgeSupport.kt `shouldEmitToFrontend`
  func shouldEmitToFrontend(_ name: String) -> Bool {
    FrontendVisibility.shared.isActive && observedEvents.withLock { $0.contains(name) }
  }

  func emitIfObserved(_ name: String, _ body: [String: Any?]) {
    DispatchQueue.main.async { [weak self] in
      guard let self, self.shouldEmitToFrontend(name) else { return }
      self.sendEvent(name, body)
    }
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeBridgeSupport.kt `withStorageRead`
func withStorageRead<T>(
  operation: String,
  code: String = "APP_STORAGE_READ_FAILED",
  message: String,
  _ block: () throws -> T
) throws -> T {
  try RecordingStorageFailure.requireAvailable()
  do {
    return try block()
  } catch let error as Exception {
    throw error
  } catch {
    RecordingStorageFailure.reportRead(operation: operation, error: error)
    throw codedException(code, message, cause: error)
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeBridgeSupport.kt `withStorageWrite`
func withStorageWrite<T>(
  operation: String,
  code: String = "APP_STORAGE_WRITE_FAILED",
  message: String,
  _ block: () throws -> T
) throws -> T {
  try RecordingStorageFailure.requireAvailable()
  do {
    return try block()
  } catch let error as Exception {
    throw error
  } catch {
    RecordingStorageFailure.report(operation: operation, category: "write_failed", error: error)
    throw codedException(code, message, cause: error)
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeBridgeSupport.kt `withTuneStorageRead`
func withTuneStorageRead<T>(operation: String, _ block: () throws -> T) throws -> T {
  try RecordingStorageFailure.requireAvailable()
  do {
    return try block()
  } catch let error as Exception {
    throw error
  } catch {
    RecordingStorageFailure.reportRead(operation: operation, error: error)
    throw codedException(TuneProfileStore.errorCode, error.localizedDescription, cause: error)
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeBridgeSupport.kt `withTuneStorageWrite`
func withTuneStorageWrite<T>(operation: String, _ block: () throws -> T) throws -> T {
  try RecordingStorageFailure.requireAvailable()
  do {
    return try block()
  } catch let error as Exception {
    throw error
  } catch {
    if let tuneError = error as? TuneProfileError, tuneError != .databaseUnavailable {
      throw codedException(TuneProfileStore.errorCode, error.localizedDescription, cause: error)
    }
    RecordingStorageFailure.report(operation: operation, category: "write_failed", error: error)
    throw codedException(TuneProfileStore.errorCode, error.localizedDescription, cause: error)
  }
}
