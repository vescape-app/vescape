import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LegalPolicyCoordinator.kt `LegalPolicyResponse`
struct LegalPolicyResponse {
  let status: Int
  let etag: String?
  let body: String?
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LegalPolicyCoordinator.kt `LegalPolicyTransport`
typealias LegalPolicyTransport = (
  _ url: String,
  _ etag: String?,
  _ onResult: @escaping (LegalPolicyResponse?) -> Void
) -> Void

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LegalPolicyCoordinator.kt `LegalPolicyPersistence`
protocol LegalPolicyPersistence {
  func read() -> String?
  func write(_ record: String)
}

struct UserDefaultsLegalPolicyPersistence: LegalPolicyPersistence {
  private static let downloadKey = "app.vescape.legalPolicies.download"

  func read() -> String? { UserDefaults.standard.string(forKey: Self.downloadKey) }
  func write(_ record: String) { UserDefaults.standard.set(record, forKey: Self.downloadKey) }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LegalPolicyCoordinator.kt `LegalPolicyDownload`
private struct LegalPolicyDownload {
  let etag: String?
  let document: LegalPolicyDocument

  static func encode(etag: String?, body: String) throws -> String {
    let record: [String: Any] = ["etag": etag ?? NSNull(), "body": body]
    return String(decoding: try JSONSerialization.data(withJSONObject: record), as: UTF8.self)
  }

  static func decode(_ record: String) -> LegalPolicyDownload? {
    // intentional-suppression: an unreadable stored download counts as absent
    guard let root = try? JSONSerialization.jsonObject(with: Data(record.utf8)) as? [String: Any],
          let body = root["body"] as? String,
          let document = LegalPolicyDocument.parse(body)
    else { return nil }
    return LegalPolicyDownload(etag: root["etag"] as? String, document: document)
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LegalPolicyCoordinator.kt `LegalPolicyCoordinator`
final class LegalPolicyCoordinator {
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LegalPolicyCoordinator.kt `LEGAL_POLICIES_PATH`
  static let legalPoliciesPath = "/legal-policies"

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LegalPolicyCoordinator.kt `REFRESH_INTERVAL_MS`
  static let refreshIntervalMs: Int64 = 5 * 60 * 1000

  private static let callTimeoutSeconds: TimeInterval = 10

  static let shared: LegalPolicyCoordinator = {
    let coordinator = LegalPolicyCoordinator(
      baseUrl: AppStatusCoordinator.serverBaseUrl,
      transport: urlSessionTransport(),
      persistence: UserDefaultsLegalPolicyPersistence(),
      nowMs: { Int64(clock_gettime_nsec_np(CLOCK_MONOTONIC) / 1_000_000) },
      bundled: bundledDocument()
    )
    _ = coordinator.addChangeListener { _ in
      onMain { BoardSessionController.shared.reloadAlertRules() }
    }
    return coordinator
  }()

  private let state: RefreshState<LegalPolicyDocument>
  var current: LegalPolicyDocument { state.current }

  private let baseUrl: String
  private let transport: LegalPolicyTransport
  private let persistence: LegalPolicyPersistence
  private let nowMs: () -> Int64
  private var etag: String?
  private var answeredAtMs: Int64?

  init(
    baseUrl: String,
    transport: @escaping LegalPolicyTransport,
    persistence: LegalPolicyPersistence,
    nowMs: @escaping () -> Int64,
    bundled: LegalPolicyDocument
  ) {
    self.baseUrl = baseUrl
    self.transport = transport
    self.persistence = persistence
    self.nowMs = nowMs
    let stored = persistence.read().flatMap(LegalPolicyDownload.decode)
    let download = stored.flatMap { $0.document.revision >= bundled.revision ? $0 : nil }
    etag = download?.etag
    state = RefreshState(download?.document ?? bundled)
  }

  func addChangeListener(_ listener: @escaping (LegalPolicyDocument) -> Void) -> () -> Void {
    state.observe(listener)
  }

  func refresh() {
    guard state.begin() else { return }
    if let answeredAtMs, nowMs() - answeredAtMs < Self.refreshIntervalMs { return state.cancel() }
    transport("\(baseUrl)\(Self.legalPoliciesPath)", etag) { [weak self] response in
      self?.onFetched(response)
    }
  }

  private func onFetched(_ response: LegalPolicyResponse?) {
    guard let response else { return state.cancel() }
    answeredAtMs = nowMs()
    guard response.status == 200,
          let body = response.body,
          let document = LegalPolicyDocument.parse(body),
          document.revision >= current.revision
    else { return state.cancel() }
    do { persistence.write(try LegalPolicyDownload.encode(etag: response.etag, body: body)) }
    catch {
      UnexpectedNativeError.report(operation: "legal_policy_download_encode", category: "json", error: error)
      return state.cancel()
    }
    etag = response.etag
    guard document != current else { return state.cancel() }
    state.publish(document)
  }

  private static func urlSessionTransport() -> LegalPolicyTransport {
    { url, etag, onResult in
      guard let target = URL(string: url) else {
        DispatchQueue.main.async { onResult(nil) }
        return
      }
      var request = URLRequest(url: target, cachePolicy: .reloadIgnoringLocalCacheData)
      request.timeoutInterval = callTimeoutSeconds
      if let etag { request.setValue(etag, forHTTPHeaderField: "If-None-Match") }
      URLSession.shared.dataTask(with: request) { data, response, error in
        let answer = error == nil ? response as? HTTPURLResponse : nil
        let result = answer.map {
          LegalPolicyResponse(
            status: $0.statusCode,
            etag: $0.value(forHTTPHeaderField: "ETag"),
            body: data.flatMap { String(data: $0, encoding: .utf8) }
          )
        }
        DispatchQueue.main.async { onResult(result) }
      }.resume()
    }
  }

  private static func bundledDocument() -> LegalPolicyDocument {
    do {
      guard let document = LegalPolicyDocument.parse(try bundledJson()) else {
        throw CocoaError(.fileReadCorruptFile)
      }
      return document
    } catch {
      UnexpectedNativeError.report(operation: "legal_policy_catalog_load", category: "bundled_asset", error: error)
      return .empty
    }
  }

  private static func bundledJson() throws -> String {
    let moduleBundle = Bundle(for: LegalPolicyCoordinator.self)
    let url =
      moduleBundle.url(forResource: "legal-policies", withExtension: "json")
      ?? moduleBundle.url(forResource: "VescapeCoreAssets", withExtension: "bundle").flatMap {
        Bundle(url: $0)?.url(forResource: "legal-policies", withExtension: "json")
      }
    guard let url else { throw CocoaError(.fileNoSuchFile) }
    return try String(contentsOf: url, encoding: .utf8)
  }
}
