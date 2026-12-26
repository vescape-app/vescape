import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LegalPolicyCoordinator.kt `LegalPolicyCoordinator`
final class LegalPolicyCoordinator {
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LegalPolicyCoordinator.kt `LEGAL_POLICIES_PATH`
  private static let legalPoliciesPath = "/legal-policies"
  private static let jsonKey = "app.vescape.legalPolicies.json"

  static let shared: LegalPolicyCoordinator = {
    let transport = AppStatusCoordinator.urlSessionTransport()
    let coordinator = LegalPolicyCoordinator(
      stored: UserDefaults.standard.string(forKey: jsonKey),
      store: { UserDefaults.standard.set($0, forKey: jsonKey) },
      download: { onResult in
        transport(
          "\(AppStatusCoordinator.serverBaseUrl)\(legalPoliciesPath)",
          AppStatusCoordinator.shared.appVersion,
          nil
        ) { body in onResult(body.map { String(decoding: $0, as: UTF8.self) }) }
      }
    )
    _ = coordinator.addChangeListener { _ in
      onMain { BoardSessionController.shared.reloadAlertRules() }
    }
    _ = AppStatusCoordinator.shared.addChangeListener { status in
      coordinator.onPublishedVersion(status?.legalPoliciesVersion)
    }
    return coordinator
  }()

  private let state: RefreshState<LegalPolicyDocument>
  var current: LegalPolicyDocument { state.current }

  private let store: (String) -> Void
  private let download: (@escaping (String?) -> Void) -> Void

  init(
    stored: String?,
    store: @escaping (String) -> Void,
    download: @escaping (@escaping (String?) -> Void) -> Void
  ) {
    state = RefreshState(stored.flatMap(LegalPolicyDocument.parse) ?? .empty)
    self.store = store
    self.download = download
  }

  func addChangeListener(_ listener: @escaping (LegalPolicyDocument) -> Void) -> () -> Void {
    state.observe(listener)
  }

  func onPublishedVersion(_ version: String?) {
    guard let version, version != current.version, state.begin() else { return }
    download { [weak self] json in self?.onDownloaded(json) }
  }

  private func onDownloaded(_ json: String?) {
    guard let document = json.flatMap(LegalPolicyDocument.parse), document != current else {
      return state.cancel()
    }
    store(document.json)
    state.publish(document)
  }
}
