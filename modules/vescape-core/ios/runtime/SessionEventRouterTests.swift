import XCTest

@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/runtime/SessionEventRouterTest.kt
final class SessionEventRouterTests: XCTestCase {
  func testRoutesEventsToOwningModuleAndPreservesReplacementOnLateUnregister() {
    let router = SessionEventRouter()
    let oldConfig = NSObject()
    let newConfig = NSObject()
    let social = NSObject()
    var received: [String] = []

    router.register(key: "config", owner: oldConfig, events: ["onBoardLights"]) { name, _ in
      received.append("old:\(name)")
    }
    router.register(key: "social", owner: social, events: ["onRideTogetherError"]) { name, _ in
      received.append("social:\(name)")
    }
    router.register(key: "config", owner: newConfig, events: ["onBoardLights"]) { name, _ in
      received.append("new:\(name)")
    }

    router.unregister(key: "config", owner: oldConfig)
    router.dispatch("onBoardLights", [:])
    router.dispatch("onRideTogetherError", [:])
    XCTAssertEqual(received, ["new:onBoardLights", "social:onRideTogetherError"])

    router.unregister(key: "config", owner: newConfig)
    router.dispatch("onBoardLights", [:])
    XCTAssertEqual(received, ["new:onBoardLights", "social:onRideTogetherError"])
  }
}
