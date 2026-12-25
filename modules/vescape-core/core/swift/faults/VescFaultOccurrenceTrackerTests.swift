import XCTest
@testable import VescapeCore

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/faults/VescFaultOccurrenceTrackerTest.kt
final class VescFaultOccurrenceTrackerTests: XCTestCase {
  private final class FakeStore: VescFaultStoring {
    var rows: [String: VescFaultOccurrence] = [:]
    var order: [String] = []

    var all: [VescFaultOccurrence] { order.compactMap { rows[$0] } }

    func getForBoard(_ boardId: String) -> [VescFaultOccurrence] {
      all.filter { $0.boardId == boardId }.sorted { $0.occurredAtMs > $1.occurredAtMs }
    }

    func getAll() -> [VescFaultOccurrence] { all }

    var openLiveFailsOnce = false

    var afterOpenLive: (() -> Void)?
    var afterWrite: (() -> Void)?

    func openLive(_ boardId: String) throws -> VescFaultOccurrence? {
      if openLiveFailsOnce {
        openLiveFailsOnce = false
        throw FakeStoreError.readFailed
      }
      let open = all
        .filter { $0.boardId == boardId && $0.clearedAtMs == nil }
        .max { $0.occurredAtMs < $1.occurredAtMs }
      let hook = afterOpenLive
      afterOpenLive = nil
      hook?()
      return open
    }

    var writesFail = false
    var failNextWriteOnly = false
    var writes = 0

    @discardableResult
    func upsert(_ occurrence: VescFaultOccurrence) -> Bool {
      if failNextWriteOnly {
        failNextWriteOnly = false
        return false
      }
      guard !writesFail else { return false }
      writes += 1
      defer {
        let hook = afterWrite
        afterWrite = nil
        hook?()
      }
      if rows[occurrence.id] == nil {
        order.append(occurrence.id)
        rows[occurrence.id] = occurrence
        return true
      }
      var existing = rows[occurrence.id]!
      existing.lastObservedAtMs = occurrence.lastObservedAtMs
      existing.clearedAtMs = occurrence.clearedAtMs
      rows[occurrence.id] = existing
      return true
    }

    @discardableResult
    func setDismissed(_ id: String, _ dismissed: Bool) -> Bool {
      guard var row = rows[id] else { return false }
      row.dismissed = dismissed
      rows[id] = row
      return true
    }
  }

  private enum FakeStoreError: Error { case readFailed }

  private var store = FakeStore()
  private var clock: Int64 = 1_000
  private var ids = 0
  private var readErrors: [String] = []

  override func setUp() {
    super.setUp()
    store = FakeStore()
    clock = 1_000
    ids = 0
    readErrors = []
  }

  private func makeTracker() -> VescFaultOccurrenceTracker {
    VescFaultOccurrenceTracker(
      store: store,
      now: { self.clock },
      newId: {
        self.ids += 1
        return "id-\(self.ids)"
      },
      onReadError: { op, _ in self.readErrors.append(op) }
    )
  }

  func testOneActivationCreatesOneOccurrenceWithAnObservedTime() {
    let tracker = makeTracker()
    var opened: [VescFaultOccurrence] = []
    tracker.onOccurrenceOpened = { opened.append($0) }

    tracker.onActiveFault(boardId: "board", code: 9)

    XCTAssertEqual(store.all.count, 1)
    let fault = store.all[0]
    XCTAssertEqual(fault.code, 9)
    XCTAssertEqual(fault.occurredAtMs, 1_000)
    XCTAssertNil(fault.clearedAtMs)
    XCTAssertFalse(fault.dismissed)
    XCTAssertEqual(opened, [fault])
  }

  func testRepeatedFramesForTheSameCodeStayOneOccurrence() {
    let tracker = makeTracker()
    tracker.onActiveFault(boardId: "board", code: 9)
    for _ in 0..<50 {
      clock += 30
      tracker.onActiveFault(boardId: "board", code: 9)
    }

    XCTAssertEqual(store.all.count, 1)
    let fault = store.all[0]
    XCTAssertGreaterThan(fault.lastObservedAtMs, fault.occurredAtMs)
    XCTAssertNil(fault.clearedAtMs)
  }

  func testNormalFrameClosesTheOpenOccurrence() {
    let tracker = makeTracker()
    tracker.onActiveFault(boardId: "board", code: 9)
    clock = 5_000
    tracker.onFaultCleared(boardId: "board")

    XCTAssertEqual(store.all[0].clearedAtMs, 5_000)
  }

  func testDirectCodeChangeClosesOldAndOpensNew() {
    let tracker = makeTracker()
    tracker.onActiveFault(boardId: "board", code: 9)
    clock = 4_000
    tracker.onActiveFault(boardId: "board", code: 6)

    XCTAssertEqual(store.all.count, 2)
    XCTAssertNotEqual(store.all[0].id, store.all[1].id)
    XCTAssertEqual(store.all[0].clearedAtMs, 4_000)
    XCTAssertEqual(store.all[1].code, 6)
    XCTAssertNil(store.all[1].clearedAtMs)
  }

  func testRestartMidFaultAdoptsOpenOccurrenceAndRetriesFailedHydration() {
    makeTracker().onActiveFault(boardId: "board", code: 9)

    let restarted = makeTracker()
    store.openLiveFailsOnce = true
    clock = 8_000
    restarted.onActiveFault(boardId: "board", code: 9)
    XCTAssertEqual(store.all.count, 1)
    XCTAssertEqual(readErrors, ["vesc_fault_open_read"])

    clock = 9_000
    restarted.onActiveFault(boardId: "board", code: 9)
    XCTAssertEqual(store.all.count, 1)
    XCTAssertEqual(store.all[0].id, "id-1")
    XCTAssertEqual(store.all[0].lastObservedAtMs, 9_000)
  }

  func testCollectionOffStopsNewOccurrencesButKeepsEvidenceDismissible() {
    let tracker = makeTracker()
    tracker.onActiveFault(boardId: "board", code: 9)
    let existing = store.all[0].id

    tracker.collectionEnabled = false
    clock = 6_000
    tracker.onActiveFault(boardId: "board", code: 6)
    tracker.onFaultCleared(boardId: "board")

    XCTAssertEqual(store.all.count, 1)
    XCTAssertNil(store.all[0].clearedAtMs)

    try! tracker.setDismissed(id: existing, dismissed: true)
    XCTAssertTrue(store.all[0].dismissed)
  }

  func testFailedCloseOnCodeChangeDoesNotOpenReplacement() {
    let tracker = makeTracker()
    tracker.onActiveFault(boardId: "board", code: 9)

    store.failNextWriteOnly = true
    clock = 5_000
    tracker.onActiveFault(boardId: "board", code: 6)

    XCTAssertEqual(store.all.count, 1)
    XCTAssertEqual(store.all[0].code, 9)
    XCTAssertNil(store.all[0].clearedAtMs)

    clock = 6_000
    tracker.onActiveFault(boardId: "board", code: 6)
    XCTAssertEqual(store.all.count, 2)
    XCTAssertEqual(store.all[0].clearedAtMs, 6_000)
    XCTAssertEqual(store.all[1].code, 6)
    XCTAssertNil(store.all[1].clearedAtMs)
  }

  func testRefreshReadsTheFaultAnIngestStoredOrClosed() {
    let tracker = makeTracker()
    tracker.onActiveFault(boardId: "board", code: 9)
    let first = store.all[0]
    store.rows[first.id]?.clearedAtMs = 2_000
    tracker.refresh(boardId: "board")

    clock = 3_000
    tracker.onActiveFault(boardId: "board", code: 9)
    XCTAssertEqual(store.all.count, 2)
    XCTAssertEqual(store.rows[first.id]?.clearedAtMs, 2_000)

    tracker.onFaultCleared(boardId: "other")
    store.upsert(VescFaultOccurrence(
      id: "watch", boardId: "other", code: 9, occurredAtMs: 2_500, lastObservedAtMs: 2_500, clearedAtMs: nil, dismissed: false))
    tracker.refresh(boardId: "other")
    clock = 4_000
    tracker.onActiveFault(boardId: "other", code: 9)
    XCTAssertEqual(store.all.filter { $0.boardId == "other" }.map(\.id), ["watch"])
  }

  private func storeWatchFault(code: Int, occurredAtMs: Int64) {
    store.upsert(VescFaultOccurrence(
      id: "watch", boardId: "board", code: code, occurredAtMs: occurredAtMs, lastObservedAtMs: occurredAtMs, clearedAtMs: nil,
      dismissed: false))
  }

  func testRefreshKeepsAnOngoingFaultWhenAnIngestStoredANewerOne() {
    let tracker = makeTracker()
    tracker.onActiveFault(boardId: "board", code: 9)
    storeWatchFault(code: 6, occurredAtMs: 2_000)
    tracker.refresh(boardId: "board")

    clock = 3_000
    tracker.onActiveFault(boardId: "board", code: 9)
    XCTAssertEqual(store.all.map(\.id), ["id-1", "watch"])
    XCTAssertEqual(store.rows["id-1"]?.lastObservedAtMs, 3_000)
    XCTAssertNil(store.rows["watch"]?.clearedAtMs)
    XCTAssertEqual(tracker.openFaultId(boardId: "board"), "id-1")

    tracker.collectionEnabled = false
    XCTAssertNil(tracker.openFaultId(boardId: "board"))
  }

  func testRefreshDuringHydrationDiscardsTheStaleRead() {
    let tracker = makeTracker()
    storeWatchFault(code: 9, occurredAtMs: 500)
    store.afterOpenLive = {
      self.store.rows["watch"]?.clearedAtMs = 600
      tracker.refresh(boardId: "board")
    }

    tracker.onActiveFault(boardId: "board", code: 9)
    XCTAssertEqual(store.rows["watch"]?.clearedAtMs, 600)
    XCTAssertEqual(tracker.openFaultId(boardId: "board"), "id-1")
  }

  func testAnOccurrenceIsOwnedWhileItsFirstWriteRunsAndAClearDropsOnlyItsOwn() {
    let tracker = makeTracker()
    var ownedDuringWrite: String?
    store.afterWrite = { ownedDuringWrite = tracker.openFaultId(boardId: "board") }
    tracker.onActiveFault(boardId: "board", code: 9)
    XCTAssertEqual(ownedDuringWrite, "id-1")

    clock = 2_000
    store.afterWrite = {
      self.storeWatchFault(code: 6, occurredAtMs: 1_900)
      tracker.refresh(boardId: "board")
      tracker.onActiveFault(boardId: "board", code: 6)
    }
    tracker.onFaultCleared(boardId: "board")
    XCTAssertEqual(store.rows["id-1"]?.clearedAtMs, 2_000)
    XCTAssertEqual(tracker.openFaultId(boardId: "board"), "watch")
  }

  private func watchFault(
    code: Int = 9, lastObservedAtMs: Int64 = 900, clearedAtMs: Int64? = nil
  ) -> VescFaultOccurrence {
    VescFaultOccurrence(
      id: "watch", boardId: "board", code: code, occurredAtMs: 500, lastObservedAtMs: lastObservedAtMs,
      clearedAtMs: clearedAtMs, dismissed: false
    )
  }

  func testAnAdoptedWatchFaultContinuesAsOneOccurrence() {
    let tracker = makeTracker()
    tracker.adopt(watchFault())
    XCTAssertEqual(tracker.openFaultId(boardId: "board"), "watch")

    clock = 3_000
    tracker.onActiveFault(boardId: "board", code: 9)
    store.upsert(watchFault(lastObservedAtMs: 3_000))
    tracker.refresh(boardId: "board")
    clock = 5_000
    tracker.onActiveFault(boardId: "board", code: 9)

    XCTAssertEqual(store.all.map(\.id), ["watch"])
    XCTAssertEqual(store.all.first?.lastObservedAtMs, 5_000)
    XCTAssertNil(store.all.first?.clearedAtMs)

    clock = 6_000
    tracker.onFaultCleared(boardId: "board")
    XCTAssertEqual(store.all.map(\.clearedAtMs), [6_000])
  }

  func testAnAdoptedFaultClosesTheFaultThePhoneStillHeldOpen() {
    let tracker = makeTracker()
    tracker.onActiveFault(boardId: "board", code: 9)
    clock = 8_000
    tracker.adopt(watchFault(code: 4))

    XCTAssertEqual(store.all.map(\.clearedAtMs), [1_000, nil])
    XCTAssertEqual(tracker.openFaultId(boardId: "board"), "watch")
  }

  func testAnAdoptedFaultThatIsAlreadyClosedIsNotReopened() {
    let tracker = makeTracker()
    tracker.adopt(watchFault(clearedAtMs: 950))
    XCTAssertNil(tracker.openFaultId(boardId: "board"))

    tracker.onActiveFault(boardId: "board", code: 9)
    XCTAssertEqual(store.all.map(\.id), ["watch", "id-1"])
  }

  func testADisabledCollectionAdoptsNothing() {
    let tracker = makeTracker()
    tracker.collectionEnabled = false
    tracker.adopt(watchFault())
    XCTAssertTrue(store.all.isEmpty)
  }
}
