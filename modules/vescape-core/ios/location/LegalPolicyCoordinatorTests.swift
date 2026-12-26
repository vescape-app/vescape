import XCTest
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/location/LegalPolicyCoordinatorTest.kt
final class LegalPolicyCoordinatorTests: XCTestCase {
  private var stored: String?
  private var downloads = 0
  private var answer: (String?) -> Void = { _ in }

  private func coordinator() -> LegalPolicyCoordinator {
    LegalPolicyCoordinator(
      stored: stored,
      store: { [unowned self] in self.stored = $0 },
      download: { [unowned self] onResult in
        self.downloads += 1
        self.answer = onResult
      }
    )
  }

  private func document(_ version: String, limitKmh: Int) -> String {
    """
    {"version":"\(version)","policies":[{"code":"BE","legalSpeedKmh":\(limitKmh),"warningSpeedKmh":20,"referenceSpeedKmh":null}]}
    """
  }

  func testANewVersionIsDownloadedOnceAndSurvivesARestart() {
    let subject = coordinator()
    var changes = 0
    _ = subject.addChangeListener { _ in changes += 1 }

    subject.onPublishedVersion("a")
    subject.onPublishedVersion("a")
    answer(document("a", limitKmh: 25))
    subject.onPublishedVersion("a")

    XCTAssertEqual(downloads, 1)
    XCTAssertEqual(changes, 1)
    XCTAssertEqual(
      coordinator().current.speeds(countryCode: "be"),
      LegalPolicySpeeds(warningSpeedKmh: 20, limitSpeedKmh: 25)
    )
  }

  func testAFailedDownloadKeepsTheStoredDocumentAndIsTriedAgain() {
    stored = document("a", limitKmh: 25)
    let subject = coordinator()

    for failure in [nil, "<html>", #"{"policies":[]}"#] {
      subject.onPublishedVersion("b")
      answer(failure)
      XCTAssertEqual(subject.current.version, "a")
    }
    subject.onPublishedVersion("b")
    answer(document("b", limitKmh: 30))

    XCTAssertEqual(downloads, 4)
    XCTAssertEqual(
      subject.current.speeds(countryCode: "BE"),
      LegalPolicySpeeds(warningSpeedKmh: 20, limitSpeedKmh: 30)
    )
  }

  func testAServerWithoutAVersionStartsNoDownload() {
    coordinator().onPublishedVersion(nil)

    XCTAssertEqual(downloads, 0)
  }

  func testAReferenceSpeedGetsTheDefaultMarginAndACountryWithoutALimitHasNoSpeeds() {
    let document = LegalPolicyDocument.parse(
      """
      {"version":"a","policies":[
        {"code":"GB","legalSpeedKmh":null,"warningSpeedKmh":null,"referenceSpeedKmh":25},
        {"code":"CZ","legalSpeedKmh":null,"warningSpeedKmh":null,"referenceSpeedKmh":null}
      ]}
      """
    )

    XCTAssertEqual(
      document?.speeds(countryCode: "GB"),
      LegalPolicySpeeds(warningSpeedKmh: 20, limitSpeedKmh: 25)
    )
    XCTAssertNil(document?.speeds(countryCode: "CZ"))
  }
}
