import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/appstatus/AppStatusCoordinator.kt `AppStatusTransport`
typealias AppStatusTransport = (
  _ url: String,
  _ appVersion: String,
  _ deviceToken: String?,
  _ onResult: @escaping (Data?) -> Void
) -> Void

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/appstatus/AppStatusCoordinator.kt `OnlineCapability`
protocol OnlineCapability: AnyObject {
  var onlineBlocked: Bool { get }

  var appVersion: String { get }

  func refresh()

  func addListener(_ listener: @escaping () -> Void) -> () -> Void
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/appstatus/AppStatusCoordinator.kt
final class AppStatusCoordinator: OnlineCapability {
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/appstatus/AppStatusCoordinator.kt `APP_STATUS_PATH`
  static let appStatusPath = "/api/app-status"

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/appstatus/AppStatusCoordinator.kt `APP_VERSION_HEADER`
  /// @parity /src/modules/profile/lib/deviceAuth.ts `APP_VERSION_HEADER`
  static let appVersionHeader = "Vescape-App-Version"

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/appstatus/AppStatusCoordinator.kt `APP_PLATFORM_HEADER`
  static let appPlatformHeader = "Vescape-App-Platform"

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/appstatus/AppStatusCoordinator.kt `APP_PLATFORM`
  static let appPlatform = "ios"

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/appstatus/AppStatusCoordinator.kt `PRODUCTION_SERVER_BASE_URL`
  /// @parity /src/config/server.ts `SERVER_URL`
  static let productionServerBaseUrl = "https://api.vescape.app"

  /// @parity /plugins/withServerOrigin.ts `IOS_INFO_PLIST_KEY`
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/appstatus/AppStatusCoordinator.kt `SERVER_BASE_URL_METADATA`
  static let serverBaseUrlInfoKey = "VescapeServerBaseUrl"

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/appstatus/AppStatusCoordinator.kt `serverBaseUrl`
  static let serverBaseUrl: String = {
    var baked = (Bundle.main.object(forInfoDictionaryKey: serverBaseUrlInfoKey) as? String) ?? ""
    while baked.hasSuffix("/") { baked.removeLast() }
    return baked.isEmpty ? productionServerBaseUrl : baked
  }()

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/appstatus/AppStatusCoordinator.kt `androidDownloadUrl`
  static let iosDownloadUrl = "\(productionServerBaseUrl)/download/ios"

  private static let callTimeoutSeconds: TimeInterval = 10

  static let shared = AppStatusCoordinator(
    installedVersion: installedMarketingVersion(),
    baseUrl: serverBaseUrl,
    transport: urlSessionTransport(),
    credentialStore: DeviceCredentialStore.shared
  )

  private let state = RefreshState<AppStatus?>(nil)
  private let requestLock = NSLock()
  private var inFlightToken: String?
  private var pendingRefresh = false

  var current: AppStatus? { state.current }

  var onlineBlocked: Bool { current?.version.status.blocksOnline ?? false }

  var appVersion: String { installedVersion }

  func addChangeListener(_ listener: @escaping (AppStatus?) -> Void) -> () -> Void {
    state.observe(listener)
  }

  func addListener(_ listener: @escaping () -> Void) -> () -> Void {
    addChangeListener { _ in listener() }
  }

  private let installedVersion: String
  private let baseUrl: String
  private let transport: AppStatusTransport
  private let credentialStore: DeviceCredentialStore?
  private let deviceTokenProvider: () -> String?

  init(
    installedVersion: String,
    baseUrl: String,
    transport: @escaping AppStatusTransport,
    credentialStore: DeviceCredentialStore? = nil,
    deviceTokenProvider: (() -> String?)? = nil
  ) {
    self.installedVersion = installedVersion
    self.baseUrl = baseUrl
    self.transport = transport
    self.credentialStore = credentialStore
    self.deviceTokenProvider = deviceTokenProvider ?? { [weak credentialStore] in
      guard let credentialStore else { return nil }
      do { return try credentialStore.read()?.token }
      catch {
        UnexpectedNativeError.report(operation: "device_credential_read", category: "secure_store_read", error: error)
        return nil
      }
    }
  }

  func refresh() {
    guard !installedVersion.isEmpty else { return }
    let token = deviceTokenProvider()
    let started: Bool = requestLock.withLock {
      if state.begin() {
        inFlightToken = token
        pendingRefresh = false
        return true
      }
      if token != inFlightToken {
        pendingRefresh = true
      }
      return false
    }
    guard started else { return }
    transport(
      "\(baseUrl)\(Self.appStatusPath)",
      installedVersion,
      token
    ) { [weak self] body in
      self?.onFetched(body, sentToken: token)
    }
  }

  private func onFetched(_ body: Data?, sentToken: String?) {
    let status = body.flatMap(decodeAppStatus)
    if let body, status != nil {
      applyDeviceTokenState(body, sentToken: sentToken)
    }
    let (listeners, shouldRetry): ([(AppStatus?) -> Void], Bool) = requestLock.withLock {
      let retry = pendingRefresh
      pendingRefresh = false
      inFlightToken = nil
      if let status {
        return (state.commit(status), retry)
      }
      state.cancel()
      return ([], retry)
    }
    if let status {
      listeners.forEach { $0(status) }
    } else {
      NSLog("[AppStatus] refresh failed; keeping \(current == nil ? "unknown" : "last") state")
    }
    if shouldRetry { refresh() }
  }

  private func applyDeviceTokenState(_ body: Data, sentToken: String?) {
    guard let store = credentialStore, let sentToken else { return }
    // intentional-suppression: device-token response subsection is optional
    guard let root = try? JSONSerialization.jsonObject(with: body) as? [String: Any],
          let token = root["deviceToken"] as? [String: Any],
          let state = token["state"] as? String
    else { return }
    switch state {
    case "valid":
      if let expiresAt = token["expiresAt"] as? String {
        do { try store.updateExpiry(expiresAt, ifToken: sentToken) }
        catch { UnexpectedNativeError.report(operation: "device_credential_expiry_write", category: "secure_store_write", error: error) }
      }
    case "expired", "revoked":
      do { try store.reject(ifToken: sentToken) }
      catch { UnexpectedNativeError.report(operation: "device_credential_reject", category: "secure_store_delete", error: error) }
    default:
      break
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/appstatus/AppStatusCoordinator.kt `installedMarketingVersion`
  static func installedMarketingVersion() -> String {
    Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
  }

  static func buildRequest(url: String, appVersion: String, deviceToken: String?) -> URLRequest? {
    guard let target = URL(string: url) else { return nil }
    var request = URLRequest(url: target)
    request.timeoutInterval = callTimeoutSeconds
    request.setValue(appVersion, forHTTPHeaderField: appVersionHeader)
    request.setValue(appPlatform, forHTTPHeaderField: appPlatformHeader)
    if let deviceToken {
      request.setValue("Bearer \(deviceToken)", forHTTPHeaderField: "Authorization")
    }
    return request
  }

  static func urlSessionTransport() -> AppStatusTransport {
    { url, appVersion, deviceToken, onResult in
      guard let request = buildRequest(url: url, appVersion: appVersion, deviceToken: deviceToken) else {
        DispatchQueue.main.async { onResult(nil) }
        return
      }
      URLSession.shared.dataTask(with: request) { data, response, _ in
        let ok = (response as? HTTPURLResponse).map { (200..<300).contains($0.statusCode) } ?? false
        DispatchQueue.main.async { onResult(ok ? data : nil) }
      }.resume()
    }
  }
}
