import VescapeCore
import XCTest
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/RideTogetherObserverTest.kt
final class RideTogetherObserverTests: XCTestCase {
  func testASignalGoesOutWithAFixInsideAPrivacyZoneWhilePresenceStaysSuppressed() throws {
    let fix = TelemetryLocationCapture(
      latitude: 52, longitude: 21, speedMps: nil, bearingDeg: nil, accuracyM: 5, altitudeM: nil,
      timestamp: 1_000, precise: true
    )
    var zones = PrivacyZoneReadState()

    XCTAssertNil(zones.presenceFix(fix))
    var context = zones.signalContext(fix, nowMs: 2_000)
    XCTAssertNotNil(RiderSignals.sendIntent(RiderSignalKind(rawValue: "down")!, context))

    try zones.reload {
      [PrivacyZoneEntity(id: "home", enabled: true, centerLatitudeE7: 520_000_000, centerLongitudeE7: 210_000_000, radiusMeters: 200)]
    }
    XCTAssertNil(zones.presenceFix(fix))
    context = zones.signalContext(fix, nowMs: 2_000)
    XCTAssertTrue(context.insidePrivacyZone)
    XCTAssertNotNil(RiderSignals.sendIntent(RiderSignalKind(rawValue: "down")!, context))

    let outside = TelemetryLocationCapture(
      latitude: 53, longitude: 21, speedMps: nil, bearingDeg: nil, accuracyM: 5, altitudeM: nil,
      timestamp: 1_000, precise: true
    )
    XCTAssertNotNil(zones.presenceFix(outside))
  }

  private func rider(presence: [String: Any]?) -> RideTogetherRosterRider? {
    RideTogetherObserver.rosterRider(["id": "ola", "presence": RideTogetherObserver.presenceMap(presence)])
  }

  func testAPresenceWithBothCoordinatesPlacesTheRider() {
    let position = rider(presence: ["lat": 52.0, "lng": 21.0])?.position

    XCTAssertEqual(position?.latitude, 52.0)
    XCTAssertEqual(position?.longitude, 21.0)
  }

  func testAPresenceMissingACoordinateLeavesTheRiderUnplacedNotAtZeroZero() {
    XCTAssertNil(RideTogetherObserver.presenceMap(["lat": 52.0, "soc": 80.0]))
    XCTAssertNil(rider(presence: ["lat": 52.0])?.position)
    XCTAssertNil(rider(presence: ["lng": 21.0])?.position)
    XCTAssertNotNil(rider(presence: ["lng": 21.0]))
  }

  func testNoPresenceLeavesTheRiderUnplaced() {
    XCTAssertNil(rider(presence: nil)?.position)
  }

  private final class RelayHarness {
    let clock = TestScheduler()
    final class Gate: OnlineCapability {
      var onlineBlocked = false
      let appVersion = "1.0.0"
      var changed: (() -> Void)?
      func refresh() {}
      func addListener(_ listener: @escaping () -> Void) -> () -> Void {
        changed = listener
        return { self.changed = nil }
      }
    }
    final class Link: RideTogetherSocket {
      let request: URLRequest
      var frames: [[String: Any]] = []
      var closed = false
      var receiver: ((Result<String?, Error>) -> Void)?
      init(_ request: URLRequest) { self.request = request }
      func open() {}
      func close() { closed = true }
      var answersPing = true
      func ping(_ completion: @escaping (Error?) -> Void) { if answersPing { completion(nil) } }
      func sendText(_ text: String, completion: @escaping (Error?) -> Void) {
        frames.append(try! JSONSerialization.jsonObject(with: Data(text.utf8)) as! [String: Any])
        completion(nil)
      }
      func receiveText(_ completion: @escaping (Result<String?, Error>) -> Void) { receiver = completion }
      func message(_ text: String) { receiver?(.success(text)) }
      var types: [String] { frames.compactMap { $0["type"] as? String } }
    }
    let gate = Gate()
    var account: String? = "acc"
    var token: String? = "token"
    var jitterValue: Double = 0.5
    var links: [Link] = []
    var demand: [Bool] = []
    var events: [(String, [String: Any?])] = []
    var newNetwork: (() -> Void)?
    lazy var observer: RideTogetherObserver = RideTogetherObserver(
      emit: { [unowned self] name, body in self.events.append((name, body)) }, online: gate, scheduler: clock,
      deviceCredential: { [unowned self] in
        guard let account = self.account, let token = self.token else { return nil }
        return DeviceCredential(serverUrl: "https://example.com", token: token, accountId: account)
      },
      onPublicRideDemandChanged: { [unowned self] in self.demand.append(self.observer.publicRideNeedsLink) },
      now: { [unowned self] in self.clock.currentTimeMs },
      jitter: { [unowned self] in self.jitterValue },
      watchNetwork: { [unowned self] onNewNetwork in
        self.newNetwork = onNewNetwork
        return { [unowned self] in self.newNetwork = nil }
      },
      makeSocket: { [unowned self] request in
        let link = Link(request)
        self.links.append(link)
        return link
      }
    )
    func ready(_ link: Link? = nil) {
      let link = link ?? links.last!
      observer.onOpen(link)
      link.message(#"{"type":"snapshot","features":["public-ride","missed-positions"]}"#)
    }
    func drop(responseCode: Int? = nil, closeCode: Int? = nil) {
      observer.onClosed(links.last!, responseCode: responseCode, closeCode: closeCode)
    }
    func offlineBuffer() {
      observer.loadPublicRide(PublicRideSwitch(on: true, until: nil), accountId: "acc")
      observer.setBoardConnected(true)
      observer.start("wss://example.com/ws/ride-together")
      ready()
      observer.onClosed(links.last!, responseCode: nil)
      var presence = RiderPresence(lat: 52, lng: 21)
      presence.atMs = 10_000
      observer.pushPresence(presence)
      observer.setBoardConnected(false)
      XCTAssertTrue(observer.publicRideNeedsLink)
    }
  }

  func testCompletedBufferOwnsReconnectRetriesWithoutGPSAndReleasesDemandOnlyAfterAck() {
    let h = RelayHarness()
    h.offlineBuffer()
    let old = h.links.last!
    h.clock.advance(1_000)
    h.ready()
    XCTAssertEqual(h.links.last!.types, ["missed-positions"])
    XCTAssertEqual(h.links.last!.request.value(forHTTPHeaderField: "Authorization"), "Bearer token")
    let firstUpload = h.links.last!
    h.clock.advance(PublicRide.missedRetryMs)
    XCTAssertTrue(firstUpload.closed)
    XCTAssertTrue(h.observer.publicRideNeedsLink)
    h.clock.advance(1_000)
    h.ready()
    let retry = h.links.last!
    XCTAssertEqual(retry.types, ["missed-positions"])
    old.message(#"{"type":"missed-stored"}"#)
    firstUpload.message(#"{"type":"missed-stored"}"#)
    XCTAssertTrue(h.observer.publicRideNeedsLink)
    retry.message(#"{"type":"missed-stored"}"#)
    XCTAssertFalse(h.observer.publicRideNeedsLink)
    XCTAssertEqual(h.demand.last, false)
    let count = h.links.count
    h.clock.advance(PublicRide.missedRetryMs * 2)
    XCTAssertEqual(h.links.count, count)
    h.observer.stop()
  }

  func testPendingUploadRespectsOnlineBlocksAnonymousUpgradesAndAccountSwitches() {
    let h = RelayHarness()
    h.offlineBuffer()
    h.gate.onlineBlocked = true
    h.gate.changed?()
    h.clock.advance(30_000)
    XCTAssertEqual(h.links.count, 1)
    XCTAssertTrue(h.observer.publicRideNeedsLink)
    h.token = nil
    h.gate.onlineBlocked = false
    h.gate.changed?()
    h.ready()
    XCTAssertTrue(h.links.last!.frames.isEmpty)
    XCTAssertTrue(h.observer.publicRideNeedsLink)
    h.token = "restored-token"
    h.observer.setAccount("acc")
    h.clock.advance(1_000)
    h.ready()
    XCTAssertEqual(h.links.last!.types, ["missed-positions"])
    h.account = "other"
    h.token = "other-token"
    h.observer.setAccount("other")
    h.clock.advance(1_000)
    h.ready()
    XCTAssertTrue(h.links.last!.frames.isEmpty)
    XCTAssertFalse(h.observer.publicRideNeedsLink)
    h.observer.stop()
  }

  func testReplayEventAndResyncEmitCurrentStateOnlyWhileActive() {
    let h = RelayHarness()
    h.observer.replayEvent("onRideTogetherConnection")
    h.observer.replayEvent("onPublicRideStatus")
    h.observer.resync()
    XCTAssertTrue(h.events.isEmpty)

    h.observer.start("wss://example.com/ws/ride-together")
    h.ready()
    h.events.removeAll()

    h.observer.replayEvent("onRideTogetherConnection")
    XCTAssertEqual(h.events.map(\.0), ["onRideTogetherConnection"])
    XCTAssertEqual(h.events.first?.1["state"] as? String, "connected")

    h.events.removeAll()
    h.observer.replayEvent("onPublicRideStatus")
    XCTAssertEqual(h.events.map(\.0), ["onPublicRideStatus"])
    XCTAssertEqual(h.events.first?.1["supported"] as? Bool, true)

    h.events.removeAll()
    h.observer.replayEvent("onRideTogetherSignalAvailability")
    XCTAssertEqual(h.events.map(\.0), ["onRideTogetherSignalAvailability"])

    h.events.removeAll()
    h.observer.replayEvent("onPublicRiders")
    XCTAssertEqual(h.events.map(\.0), ["onPublicRiders"])

    h.events.removeAll()
    h.observer.replayEvent("onPublicPins")
    XCTAssertEqual(h.events.map(\.0), ["onPublicPins"])

    h.events.removeAll()
    h.observer.replayEvent("onRecentRiders")
    XCTAssertEqual(h.events.map(\.0), ["onRecentRiders"])

    h.events.removeAll()
    h.observer.resync()
    XCTAssertEqual(
      Set(h.events.map(\.0)),
      [
        "onRideTogetherConnection",
        "onRideTogetherSignalAvailability",
        "onPublicRideStatus",
        "onPublicRiders",
        "onPublicPins",
        "onRecentRiders",
      ]
    )
    XCTAssertEqual(h.events.last { $0.0 == "onPublicRideStatus" }?.1["supported"] as? Bool, true)

    h.observer.stop()
    h.events.removeAll()
    h.observer.replayEvent("onPublicRideStatus")
    h.observer.resync()
    XCTAssertTrue(h.events.isEmpty)
  }

  func testAStoredSwitchLoadedAfterTheRelaySnapshotStillGoesPublic() {
    let h = RelayHarness()
    h.observer.setBoardConnected(true)
    h.observer.start("wss://example.com/ws/ride-together")
    h.ready()
    XCTAssertTrue(h.links.last!.frames.isEmpty)

    h.observer.loadPublicRide(PublicRideSwitch(on: true, until: nil), accountId: "acc")

    XCTAssertEqual(h.links.last!.types, ["public-on"])
    XCTAssertEqual(h.demand.last, true)
    h.observer.stop()
  }

  func testStartingOnAnotherServerClosesTheOldLink() {
    let h = RelayHarness()
    h.observer.start("wss://example.com/ws/ride-together")
    h.ready()
    let old = h.links.last!

    h.observer.start("wss://other.example.com/ws/ride-together")

    XCTAssertTrue(old.closed)
    XCTAssertEqual(h.links.count, 2)
    h.observer.stop()
  }

  func testALostLinkBacksOffWithACapAndRetriesAtOnceOnANewNetworkOrForeground() {
    let h = RelayHarness()
    h.observer.loadPublicRide(PublicRideSwitch(on: true, until: nil), accountId: "acc")
    h.observer.setBoardConnected(true)
    h.clock.advance(0)
    h.observer.start("wss://example.com/ws/ride-together")
    h.ready()
    for expectedDelay: Int64 in [500, 1_000, 2_000, 3_000, 3_000] {
      let count = h.links.count
      h.drop()
      h.clock.advance(expectedDelay - 1)
      XCTAssertEqual(h.links.count, count)
      h.clock.advance(1)
      XCTAssertEqual(h.links.count, count + 1)
    }

    h.drop()
    let waiting = h.links.count
    h.newNetwork!()
    XCTAssertEqual(h.links.count, waiting + 1)
    h.clock.advance(4_000)
    XCTAssertEqual(h.links.count, waiting + 1)

    let pending = h.links.last!
    h.newNetwork!()
    XCTAssertTrue(pending.closed)
    XCTAssertEqual(h.links.count, waiting + 2)

    h.drop()
    h.observer.resync()
    XCTAssertEqual(h.links.count, waiting + 3)
    h.observer.resync()
    XCTAssertEqual(h.links.count, waiting + 3)

    h.ready()
    h.newNetwork!()
    h.observer.resync()
    XCTAssertEqual(h.links.count, waiting + 3)

    h.observer.stop()
    XCTAssertNil(h.newNetwork)
  }

  func testShortLivedOpensDoNotResetBackoffUntilTheLinkStaysUpPastStability() {
    let h = RelayHarness()
    h.observer.start("wss://example.com/ws/ride-together")
    for expectedDelay: Int64 in [1_000, 2_000, 5_000, 10_000] {
      h.ready()
      h.clock.advance(1_200)
      let count = h.links.count
      h.drop()
      h.clock.advance(expectedDelay - 1)
      XCTAssertEqual(h.links.count, count)
      h.clock.advance(1)
      XCTAssertEqual(h.links.count, count + 1)
    }

    h.ready()
    h.clock.advance(15_000)
    let stableCount = h.links.count
    h.drop()
    h.clock.advance(999)
    XCTAssertEqual(h.links.count, stableCount)
    h.clock.advance(1)
    XCTAssertEqual(h.links.count, stableCount + 1)
    h.observer.stop()
  }

  func testServerReplacedRevokedAnd429ClosesEscalateOnPenalizedScheduleEvenWhileSharing() {
    let h = RelayHarness()
    h.observer.loadPublicRide(PublicRideSwitch(on: true, until: nil), accountId: "acc")
    h.observer.setBoardConnected(true)
    h.clock.advance(0)
    h.observer.start("wss://example.com/ws/ride-together")
    h.ready()
    h.clock.advance(20_000)

    h.jitterValue = 0.0
    let afterStable = h.links.count
    h.drop(closeCode: 4001)
    h.clock.advance(3_749)
    XCTAssertEqual(h.links.count, afterStable)
    h.clock.advance(1)
    XCTAssertEqual(h.links.count, afterStable + 1)

    h.ready()
    h.clock.advance(20_000)
    h.jitterValue = 1.0
    let afterSecond = h.links.count
    h.drop(closeCode: 4002)
    h.clock.advance(12_499)
    XCTAssertEqual(h.links.count, afterSecond)
    h.clock.advance(1)
    XCTAssertEqual(h.links.count, afterSecond + 1)

    h.jitterValue = 0.5
    let afterRateLimit = h.links.count
    h.drop(responseCode: 429)
    h.clock.advance(29_999)
    XCTAssertEqual(h.links.count, afterRateLimit)
    h.clock.advance(1)
    XCTAssertEqual(h.links.count, afterRateLimit + 1)

    let beforeSignIn = h.links.count
    h.drop(closeCode: 4002)
    h.token = "fresh-token"
    h.observer.setAccount("acc")
    XCTAssertEqual(h.links.count, beforeSignIn + 1)
    XCTAssertEqual(h.links.last!.request.value(forHTTPHeaderField: "Authorization"), "Bearer fresh-token")
    h.observer.stop()
  }

  func testAnIdleObserverBacksOffWhileASharingOneKeepsRetryingFast() {
    let h = RelayHarness()
    h.observer.start("wss://example.com/ws/ride-together")
    h.ready()
    h.drop()
    let idle = h.links.count
    h.clock.advance(500)
    XCTAssertEqual(h.links.count, idle)

    h.observer.loadPublicRide(PublicRideSwitch(on: true, until: nil), accountId: "acc")
    h.observer.setBoardConnected(true)
    h.clock.advance(0)
    XCTAssertEqual(h.links.count, idle + 1)
    h.observer.stop()
  }

  func testAnAppStatusRefreshDuringBackoffOpensExactlyOneLink() {
    let h = RelayHarness()
    h.observer.start("wss://example.com/ws/ride-together")
    h.ready()
    h.drop()
    let waiting = h.links.count

    h.gate.changed?()
    h.clock.advance(4_000)

    XCTAssertEqual(h.links.count, waiting + 1)
    h.observer.stop()
  }

  func testABlockedRelayIsNotRetriedByANewNetworkOrForeground() {
    let h = RelayHarness()
    h.observer.start("wss://example.com/ws/ride-together")
    h.ready()
    h.gate.onlineBlocked = true
    h.gate.changed?()
    let count = h.links.count

    h.newNetwork!()
    h.observer.resync()

    XCTAssertEqual(h.links.count, count)
    h.observer.stop()
  }

  func testAnOnlineBlockDropsRecentRidersForGood() {
    let h = RelayHarness()
    h.observer.start("wss://example.com/ws/ride-together")
    h.ready()
    h.links.last!.message(#"{"type":"nearby-recent","now":1,"riders":[{"accountId":"a","nick":"Ola","nationality":null,"distanceKm":2,"lastSeenDay":"2026-06-30"}]}"#)
    func recentCount() -> Int? { (h.events.last { $0.0 == "onRecentRiders" }?.1["riders"] as? [Any])?.count }
    XCTAssertEqual(recentCount(), 1)

    h.gate.onlineBlocked = true
    h.gate.changed?()
    h.observer.resync()

    XCTAssertEqual(recentCount(), 0)
    h.observer.stop()
  }

  func testAHandshakeThatNeverCompletesIsDroppedAndRetried() {
    let h = RelayHarness()
    h.observer.start("wss://example.com/ws/ride-together")
    let hung = h.links.last!

    h.clock.advance(5_000)
    XCTAssertTrue(hung.closed)
    h.clock.advance(1_000)

    XCTAssertEqual(h.links.count, 2)
    h.observer.stop()
  }

  func testARelayThatStopsAnsweringPingsIsDroppedAndRetried() {
    let h = RelayHarness()
    h.observer.start("wss://example.com/ws/ride-together")
    h.ready()
    h.links.last!.answersPing = false
    let count = h.links.count

    h.clock.advance(10_000)

    XCTAssertTrue(h.links[count - 1].closed)
    h.clock.advance(1_000)
    XCTAssertEqual(h.links.count, count + 1)
    h.observer.stop()
  }
}
