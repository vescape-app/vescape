import XCTest
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/alerts/EffectsPacksTest.kt
final class EffectsPacksTests: XCTestCase {
  private let packSlots: Set = ["severity.positive", "severity.info", "severity.warning", "severity.critical"]

  private func lookup(_ slot: String, overrides: Set<String> = []) -> String {
    lookupSlot(slot, hasOverride: { overrides.contains($0) }, packHas: { self.packSlots.contains($0) })
  }

  func testMissingOptionalSlotsFallBackToTheirSeveritySound() {
    XCTAssertEqual(lookup("cue.on"), "severity.positive")
    XCTAssertEqual(lookup("cue.off"), "severity.warning")
  }

  func testOverrideOnTheOptionalSlotWins() {
    XCTAssertEqual(lookup("cue.on", overrides: ["cue.on", "severity.positive"]), "cue.on")
  }

  func testOverrideOnTheFallbackSlotCoversTheMissingCue() {
    XCTAssertEqual(lookup("cue.on", overrides: ["severity.positive"]), "severity.positive")
  }

  func testRemovedCuesPlayFixedSeverities() {
    XCTAssertEqual(appCueSlot("error"), "severity.critical")
    XCTAssertEqual(appCueSlot("rideTogether.riderJoined"), "severity.info")
    XCTAssertEqual(appCueSlot("rideTogether.riderLeft"), "severity.warning")
    XCTAssertEqual(appCueSlot("rideTogether.lost"), "severity.warning")
    XCTAssertEqual(appCueSlot("rideTogether.restored"), "severity.positive")
  }

  func testRiderSignalCuesPlayTheirSeverityAtAdvisoryPriority() {
    XCTAssertEqual(appCueSlot("rideTogether.signal.serious"), "severity.critical")
    XCTAssertEqual(appCueSlot("rideTogether.signal.minor"), "severity.warning")
    XCTAssertEqual(appCueSlot("rideTogether.signal.down"), "severity.info")
    XCTAssertEqual(appCueSlot("rideTogether.signal.wait"), "severity.info")
    XCTAssertEqual(appCueSlot("rideTogether.hazard.terrain"), "severity.warning")
    XCTAssertEqual(appCueSlot("rideTogether.hazard.sent"), "severity.info")
    XCTAssertNil(appCueSlot("rideTogether.hazard.lava"))
    XCTAssertEqual(appCuePriority("rideTogether.hazard.water"), .advisory)
    XCTAssertEqual(appCueSlot("rideTogether.signal.board"), "severity.warning")
    XCTAssertEqual(appCueSlot("rideTogether.signal.ok"), "severity.positive")
    XCTAssertEqual(appCueVoiceKey("rideTogether.signal.wait"), "rideTogether.signal.wait")
    XCTAssertEqual(appCuePriority("rideTogether.signal.battery"), .advisory)
    XCTAssertEqual(appCuePriority("rideTogether.riderJoined"), .social)
  }

  func testEverySignalAndHazardKindHasACueWithItsSeverity() {
    for kind in RiderSignalKind.allCases {
      let cue = "rideTogether.signal.\(kind.rawValue)"
      XCTAssertTrue(rideTogetherCues.contains(cue), cue)
      XCTAssertEqual(appCueSlot(cue), "severity.\(kind.severity.rawValue)", cue)
    }
    for kind in RideHazardKind.allCases {
      let cue = RideHazardCues.cuePrefix + kind.rawValue
      XCTAssertTrue(rideTogetherCues.contains(cue), cue)
      XCTAssertEqual(appCueSlot(cue), "severity.warning", cue)
    }
  }
}
