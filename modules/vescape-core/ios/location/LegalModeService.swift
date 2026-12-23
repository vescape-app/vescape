import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LegalModeService.kt `LegalModeFailure`
struct LegalModeFailure: Error {
  let code: String
  let message: String
  let cause: Error?

  init(code: String, message: String, cause: Error? = nil) {
    self.code = code
    self.message = message
    self.cause = cause
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LegalModeService.kt
final class LegalModeService {
  static let shared = LegalModeService()

  private let appData: AppDataRepository
  private let coordinator: BoardSessionController
  private let resolver: LegalPolicyResolver
  private let catalog: LegalPolicyCatalog

  init(
    appData: AppDataRepository = .shared,
    coordinator: BoardSessionController = .shared,
    resolver: LegalPolicyResolver = LegalPolicyResolver(),
    catalog: LegalPolicyCatalog = LegalPolicyCatalog()
  ) {
    self.appData = appData
    self.coordinator = coordinator
    self.resolver = resolver
    self.catalog = catalog
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LegalModeService.kt `refreshLegalPolicy`
  func refreshLegalPolicy() async throws {
    try RecordingStorageFailure.requireAvailable()
    let settings: [String: Any?]
    do { settings = try appData.getSettings() }
    catch {
      RecordingStorageFailure.reportRead(operation: "legal_policy_settings_read", error: error)
      throw LegalModeFailure(code: "APP_STORAGE_READ_FAILED", message: "Could not read settings", cause: error)
    }
    let lastLocation = settings["lastGpsLocation"] as? [String: Any]
    let latitude = lastLocation?["latitude"] as? Double
    let longitude = lastLocation?["longitude"] as? Double
    let resolution: LegalPolicyResolution = if let latitude, let longitude {
      await resolver.resolve(latitude: latitude, longitude: longitude)
    } else {
      .resolved(nil)
    }
    if case .cancelled = resolution {
      throw LegalModeFailure(code: "LEGAL_POLICY_CANCELLED", message: "Legal Policy refresh was cancelled")
    }
    guard case .resolved(let countryCode) = resolution else {
      throw LegalModeFailure(code: "LEGAL_POLICY_UNAVAILABLE", message: "Could not resolve Legal Policy")
    }
    do {
      try appData.updateLegalPolicy(jurisdictionCode: countryCode)
      onMain { self.coordinator.reloadAlertRules() }
    } catch {
      RecordingStorageFailure.report(operation: "legal_policy_save", category: "write_failed", error: error)
      throw LegalModeFailure(code: "APP_STORAGE_WRITE_FAILED", message: "Could not save Legal Policy", cause: error)
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LegalModeService.kt `setLegalMode`
  func setLegalMode(boardId: String, enabled: Bool) throws {
    try RecordingStorageFailure.requireAvailable()
    let board: [String: Any?]?
    do { board = try appData.getBoard(boardId) }
    catch {
      RecordingStorageFailure.reportRead(operation: "legal_mode_board_read", error: error)
      throw LegalModeFailure(code: "APP_STORAGE_READ_FAILED", message: "Could not read Board", cause: error)
    }
    guard board != nil else {
      throw LegalModeFailure(code: "BOARD_NOT_FOUND", message: "Board not found: \(boardId)")
    }
    if enabled {
      if let (code, message) = onMainSync({ self.coordinator.legalModeEnableError(boardId: boardId) }) {
        throw LegalModeFailure(code: code, message: message)
      }
      let settings: [String: Any?]
      do { settings = try appData.getSettings() }
      catch {
        RecordingStorageFailure.reportRead(operation: "legal_mode_settings_read", error: error)
        throw LegalModeFailure(code: "APP_STORAGE_READ_FAILED", message: "Could not read settings", cause: error)
      }
      let jurisdictionCode =
        ((settings["legalPolicy"] ?? nil) as? [String: Any])?["jurisdictionCode"] as? String
      guard let jurisdictionCode, catalog.speeds(countryCode: jurisdictionCode) != nil else {
        throw LegalModeFailure(code: "LEGAL_POLICY_UNRESOLVED", message: "Resolved Legal Policy required")
      }
    }
    do {
      try appData.updateLegalMode(boardId: boardId, enabled: enabled)
      onMain { self.coordinator.reloadAlertRules() }
    } catch {
      RecordingStorageFailure.report(operation: "legal_mode_save", category: "write_failed", error: error)
      throw LegalModeFailure(code: "APP_STORAGE_WRITE_FAILED", message: "Could not save Legal Mode", cause: error)
    }
  }
}
