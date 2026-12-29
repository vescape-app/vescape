import XCTest
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/appstatus/AppStatusCoordinatorTest.kt
final class AppStatusCoordinatorTests: XCTestCase {
  func testConcurrentRegistrationRemovalAndRefresh() {
    let body = statusBody("current")
    let subject = AppStatusCoordinator(
      installedVersion: "0.70.0", baseUrl: "", transport: { _, _, _, done in done(body) },
      deviceTokenProvider: { nil }
    )
    DispatchQueue.concurrentPerform(iterations: 500) { _ in
      let remove = subject.addChangeListener { _ in
        XCTAssertNotNil(subject.current)
        subject.addListener {}()
      }
      subject.refresh()
      remove()
    }
    var calls = 0
    let remove = subject.addListener { calls += 1 }
    subject.refresh()
    remove()
    subject.refresh()
    XCTAssertEqual(calls, 1)
  }

  private final class RecordingTransport {
    var urls: [String] = []
    var versions: [String] = []
    var deviceTokens: [String?] = []
    private var pending: [(Data?) -> Void] = []

    var inFlight: Int { pending.count }

    lazy var transport: AppStatusTransport = {
      [unowned self] url, appVersion, deviceToken, onResult in
      self.urls.append(url)
      self.versions.append(appVersion)
      self.deviceTokens.append(deviceToken)
      self.pending.append(onResult)
    }

    func resolveAll(_ body: Data?) {
      let callbacks = pending
      pending.removeAll()
      for callback in callbacks { callback(body) }
    }
  }

  private func coordinator(
    _ transport: RecordingTransport,
    installedVersion: String = "0.70.0",
    deviceToken: String? = nil
  ) -> AppStatusCoordinator {
    AppStatusCoordinator(
      installedVersion: installedVersion,
      baseUrl: "https://api.vescape.app",
      transport: transport.transport,
      deviceTokenProvider: { deviceToken }
    )
  }

  func testOptionallySuppliesTheDeviceTokenToAppStatus() {
    let transport = RecordingTransport()

    coordinator(transport, deviceToken: "device-token").refresh()

    XCTAssertEqual(transport.deviceTokens.count, 1)
    XCTAssertEqual(transport.deviceTokens[0], "device-token")
  }

  private func statusBody(_ status: String, latest: String = "0.80.2") -> Data {
    Data(#"{"version":{"installed":"0.70.0","latest":"\#(latest)","status":"\#(status)"},"messages":[]}"#.utf8)
  }

  func testRequestsTheAppStatusRouteWithTheInstalledMarketingVersion() {
    let transport = RecordingTransport()

    coordinator(transport).refresh()

    XCTAssertEqual(transport.urls, ["https://api.vescape.app/api/app-status"])
    XCTAssertEqual(transport.versions, ["0.70.0"])
  }

  func testDuplicateForegroundRefreshesShareOneInFlightRequest() {
    let transport = RecordingTransport()
    let coordinator = coordinator(transport)

    coordinator.refresh()
    coordinator.refresh()
    coordinator.refresh()

    XCTAssertEqual(transport.inFlight, 1)
    XCTAssertEqual(transport.urls.count, 1)

    transport.resolveAll(statusBody("current"))
    coordinator.refresh()
    XCTAssertEqual(transport.urls.count, 2)
  }

  func testStartsUnknownAndStaysUnknownWhenTheFirstFetchFails() {
    let transport = RecordingTransport()
    let coordinator = coordinator(transport)
    var changes = 0
    _ = coordinator.addChangeListener { _ in changes += 1 }

    XCTAssertNil(coordinator.current)
    coordinator.refresh()
    transport.resolveAll(nil)

    XCTAssertNil(coordinator.current)
    XCTAssertEqual(changes, 0)
  }

  func testAnInvalidResponseFailsOpenExactlyLikeATransportFailure() {
    let transport = RecordingTransport()
    let coordinator = coordinator(transport)

    coordinator.refresh()
    transport.resolveAll(Data(#"{"version":{"installed":"0.70.0"}}"#.utf8))

    XCTAssertNil(coordinator.current)
  }

  func testASuccessfulResultSurvivesALaterFailedRefresh() {
    let transport = RecordingTransport()
    let coordinator = coordinator(transport)
    var seen: [AppVersionStatus?] = []
    _ = coordinator.addChangeListener { seen.append($0?.version.status) }

    coordinator.refresh()
    transport.resolveAll(statusBody("online-blocked"))
    XCTAssertEqual(coordinator.current?.version.status, .onlineBlocked)

    coordinator.refresh()
    transport.resolveAll(nil)
    XCTAssertEqual(coordinator.current?.version.status, .onlineBlocked)
    XCTAssertEqual(seen, [.onlineBlocked])
  }

  func testALaterSuccessReplacesThePreviousResult() {
    let transport = RecordingTransport()
    let coordinator = coordinator(transport)

    coordinator.refresh()
    transport.resolveAll(statusBody("update-warning"))
    coordinator.refresh()
    transport.resolveAll(statusBody("current", latest: "0.81.0"))

    XCTAssertEqual(coordinator.current?.version.status, .current)
    XCTAssertEqual(coordinator.current?.version.latest, "0.81.0")
  }

  func testAnUnreadableInstalledVersionNeverFetches() {
    let transport = RecordingTransport()

    coordinator(transport, installedVersion: "").refresh()

    XCTAssertTrue(transport.urls.isEmpty)
  }

  private final class InMemoryCredentialStorage: DeviceCredentialStorage {
    var data: Data?
    var state: String?

    func read() -> (OSStatus, Data?) {
      guard let data else { return (errSecItemNotFound, nil) }
      return (errSecSuccess, data)
    }

    func write(_ data: Data) -> OSStatus {
      self.data = data
      return errSecSuccess
    }

    func delete() -> OSStatus {
      data = nil
      return errSecSuccess
    }
  }

  func testStaleRevokedResponseNeverWipesANewerCredentialAndQueuesAFollowUpRefresh() throws {
    let transport = RecordingTransport()
    let store = DeviceCredentialStore(storage: InMemoryCredentialStorage())
    try store.write(DeviceCredential(serverUrl: "https://api.vescape.app", token: "token-a", accountId: "acc-1", expiresAt: nil))
    let subject = AppStatusCoordinator(
      installedVersion: "0.112.0",
      baseUrl: "https://api.vescape.app",
      transport: transport.transport,
      credentialStore: store
    )

    subject.refresh()
    XCTAssertEqual(transport.deviceTokens, ["token-a"])

    try store.write(DeviceCredential(serverUrl: "https://api.vescape.app", token: "token-b", accountId: "acc-1", expiresAt: nil))
    subject.refresh()
    XCTAssertEqual(transport.inFlight, 1)

    transport.resolveAll(
      Data(#"{"version":{"installed":"0.112.0","latest":"0.112.0","status":"current"},"messages":[],"deviceToken":{"state":"revoked"}}"#.utf8)
    )

    XCTAssertEqual(try store.read()?.token, "token-b")
    XCTAssertEqual(transport.deviceTokens, ["token-a", "token-b"])
  }

  func testQueuesAFollowUpRefreshEvenAfterAFailedFetchWhenTokenChangedMidFlight() {
    let transport = RecordingTransport()
    var currentToken: String? = "token-a"
    let subject = AppStatusCoordinator(
      installedVersion: "0.112.0",
      baseUrl: "https://api.vescape.app",
      transport: transport.transport,
      deviceTokenProvider: { currentToken }
    )

    subject.refresh()
    currentToken = "token-b"
    subject.refresh()
    transport.resolveAll(nil)

    XCTAssertEqual(transport.deviceTokens, ["token-a", "token-b"])
  }

  func testTransportRequestCarriesVersionPlatformAndOptionalBearerHeaders() {
    let request = AppStatusCoordinator.buildRequest(
      url: "https://api.vescape.app/api/app-status",
      appVersion: "0.112.0",
      deviceToken: "token-1"
    )

    XCTAssertEqual(request?.value(forHTTPHeaderField: AppStatusCoordinator.appVersionHeader), "0.112.0")
    XCTAssertEqual(request?.value(forHTTPHeaderField: AppStatusCoordinator.appPlatformHeader), "ios")
    XCTAssertEqual(request?.value(forHTTPHeaderField: "Authorization"), "Bearer token-1")
  }
}
