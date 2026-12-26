import XCTest
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/location/LegalPolicyCoordinatorTest.kt
final class LegalPolicyCoordinatorTests: XCTestCase {
  private final class RecordingTransport {
    var urls: [String] = []
    var etags: [String?] = []
    private var pending: [(LegalPolicyResponse?) -> Void] = []

    lazy var transport: LegalPolicyTransport = { [unowned self] url, etag, onResult in
      self.urls.append(url)
      self.etags.append(etag)
      self.pending.append(onResult)
    }

    func answer(_ response: LegalPolicyResponse?) {
      let callbacks = pending
      pending.removeAll()
      for callback in callbacks { callback(response) }
    }
  }

  private final class MemoryPersistence: LegalPolicyPersistence {
    var record: String?
    func read() -> String? { record }
    func write(_ record: String) { self.record = record }
  }

  private var nowMs: Int64 = 1_000
  private let transport = RecordingTransport()
  private let persistence = MemoryPersistence()

  private func coordinator(bundledRevision: Int = 2) throws -> LegalPolicyCoordinator {
    LegalPolicyCoordinator(
      baseUrl: "https://api.vescape.app",
      transport: transport.transport,
      persistence: persistence,
      nowMs: { [unowned self] in self.nowMs },
      bundled: try LegalPolicyFixtures.document(revision: bundledRevision)
    )
  }

  private func ok(_ revision: Int, limitKmh: Int = 30) throws -> LegalPolicyResponse {
    LegalPolicyResponse(
      status: 200,
      etag: "\"r\(revision)\"",
      body: try LegalPolicyFixtures.body(
        revision: revision,
        ["legalSpeedKmh": limitKmh, "referenceSpeedKmh": limitKmh]
      )
    )
  }

  private func refreshLater(_ subject: LegalPolicyCoordinator, _ response: LegalPolicyResponse?) {
    nowMs += LegalPolicyCoordinator.refreshIntervalMs
    subject.refresh()
    transport.answer(response)
  }

  func testTheBundledDocumentIsActiveWithoutANetworkAnswer() throws {
    let subject = try coordinator()

    subject.refresh()

    XCTAssertEqual(subject.current.revision, 2)
    XCTAssertEqual(
      subject.current.speeds(countryCode: "BE"),
      LegalPolicySpeeds(warningSpeedKmh: 20, limitSpeedKmh: 25)
    )
    XCTAssertEqual(transport.urls, ["https://api.vescape.app/legal-policies"])
    XCTAssertEqual(transport.etags, [nil])
  }

  func testANewDocumentReplacesTheOldOneNotifiesOnceAndSurvivesARestartWithItsETag() throws {
    let subject = try coordinator()
    var seen: [LegalPolicySpeeds?] = []
    _ = subject.addChangeListener { _ in seen.append(subject.current.speeds(countryCode: "BE")) }

    subject.refresh()
    transport.answer(try ok(3))

    XCTAssertEqual(seen, [LegalPolicySpeeds(warningSpeedKmh: 20, limitSpeedKmh: 30)])
    let restarted = try coordinator()
    XCTAssertEqual(restarted.current, subject.current)
    restarted.refresh()
    XCTAssertEqual(transport.etags, [nil, "\"r3\""])
  }

  func testTheSameDocumentStoresItsETagWithoutAChangeEvent() throws {
    let subject = try coordinator()
    var changes = 0
    _ = subject.addChangeListener { _ in changes += 1 }

    refreshLater(subject, try ok(2, limitKmh: 25))
    refreshLater(subject, LegalPolicyResponse(status: 304, etag: "\"r2\"", body: nil))

    XCTAssertEqual(changes, 0)
    XCTAssertEqual(transport.etags, [nil, "\"r2\""])
    XCTAssertEqual(subject.current.revision, 2)
  }

  func testAUselessAnswerChangesNeitherTheActiveNorTheStoredDocument() throws {
    let subject = try coordinator()
    refreshLater(subject, try ok(3))
    let active = subject.current
    let stored = persistence.record
    var changes = 0
    _ = subject.addChangeListener { _ in changes += 1 }

    let answers: [LegalPolicyResponse?] = [
      nil,
      LegalPolicyResponse(status: 304, etag: nil, body: nil),
      LegalPolicyResponse(status: 503, etag: nil, body: #"{"error":"unavailable"}"#),
      LegalPolicyResponse(status: 500, etag: "\"r9\"", body: try ok(9).body),
      LegalPolicyResponse(status: 200, etag: "\"r9\"", body: #"{"revision":9,"policies":[]}"#),
      LegalPolicyResponse(status: 200, etag: "\"r9\"", body: "<html>"),
      try ok(2),
    ]
    answers.forEach { refreshLater(subject, $0) }

    XCTAssertEqual(subject.current, active)
    XCTAssertEqual(persistence.record, stored)
    XCTAssertEqual(changes, 0)
    XCTAssertEqual(transport.etags.last, "\"r3\"")
  }

  func testAStoredDownloadOlderThanTheBundledDocumentIsNotUsed() throws {
    refreshLater(try coordinator(), try ok(3))

    let updated = try coordinator(bundledRevision: 4)
    updated.refresh()

    XCTAssertEqual(updated.current.revision, 4)
    XCTAssertEqual(transport.etags, [nil, nil])
  }

  func testACorruptStoredDownloadCountsAsAbsent() throws {
    refreshLater(try coordinator(), try ok(3))
    let stored = try XCTUnwrap(persistence.record)

    for record in ["", "[]", "{}", String(stored.dropLast(20)), #"{"etag":"\"r3\"","body":"{}"}"#] {
      persistence.record = record
      let subject = try coordinator()
      refreshLater(subject, nil)

      XCTAssertEqual(subject.current.revision, 2, record)
      XCTAssertEqual(transport.etags.last, .some(nil), record)
    }
  }

  func testAnAnswerThrottlesTheNextRefreshAndAFailedRequestDoesNot() throws {
    let subject = try coordinator()

    subject.refresh()
    subject.refresh()
    XCTAssertEqual(transport.urls.count, 1)
    transport.answer(nil)
    subject.refresh()
    XCTAssertEqual(transport.urls.count, 2)
    transport.answer(try ok(3))
    nowMs += LegalPolicyCoordinator.refreshIntervalMs - 1
    subject.refresh()
    XCTAssertEqual(transport.urls.count, 2)
    nowMs += 1
    subject.refresh()
    XCTAssertEqual(transport.urls.count, 3)
  }

  func testACountryThatLosesItsLimitInANewDocumentHasNoSpeeds() throws {
    let subject = try coordinator()

    subject.refresh()
    transport.answer(LegalPolicyResponse(
      status: 200,
      etag: nil,
      body: try LegalPolicyFixtures.body(
        revision: 3,
        ["legalSpeedKmh": NSNull(), "warningSpeedKmh": NSNull(), "referenceSpeedKmh": NSNull()]
      )
    ))

    XCTAssertEqual(subject.current.revision, 3)
    XCTAssertNil(subject.current.speeds(countryCode: "BE"))
  }
}
