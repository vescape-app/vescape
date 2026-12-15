import XCTest

@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/runtime/FrontendOwnerTest.kt
final class FrontendOwnerTests: XCTestCase {
  private let owner = FrontendOwner()
  private let old = NSObject()
  private let new = NSObject()
  private var attached: String?

  func testLateTeardownOfReplacedFrontendKeepsTheNewOneAttached() {
    owner.attach(old) { self.attached = "old" }
    owner.attach(new) { self.attached = "new" }
    owner.release(old) { self.attached = nil }
    XCTAssertEqual(attached, "new")

    owner.release(new) { self.attached = nil }
    XCTAssertNil(attached)
  }

  func testTeardownOfFrontendThatAttachedLastRestoresTheSurvivor() {
    owner.attach(new) { self.attached = "new" }
    owner.attach(old) { self.attached = "old" }
    owner.release(old) { self.attached = nil }
    XCTAssertEqual(attached, "new")
  }
}
