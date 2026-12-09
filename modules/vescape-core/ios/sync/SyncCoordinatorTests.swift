import Foundation
import GRDB
import XCTest

@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/sync/SyncCoordinatorTest.kt
final class SyncCoordinatorTests: XCTestCase {
  private final class FakeSyncServer: SyncTransport, @unchecked Sendable {
    var receivedBatches: [[String: Any]] = []
    var handler: (([String: Any]) -> SyncResponse)?

    func send(_ body: String) async -> SyncResponse {
      let data = body.data(using: .utf8) ?? Data()
      let json = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
      receivedBatches.append(json)
      if let handler { return handler(json) }
      return acceptAll(json)
    }

    func acceptAll(_ json: [String: Any]) -> SyncResponse {
      var accepted: [String: Int] = [:]
      for table in SyncTable.allCases {
        let count = (json[table.wire] as? [Any])?.count ?? 0
        accepted[table.wire] = count
      }
      let data = try! JSONSerialization.data(withJSONObject: ["accepted": accepted])
      return .accepted(String(data: data, encoding: .utf8)!)
    }
  }

  private var queue: DatabaseQueue!
  private var fence: DatabaseReplacementFence!
  private var store: SyncStore!
  private var server: FakeSyncServer!
  private var nowMs: Int64 = 10_000
  private var env = SyncEnvironment(
    ridingSamples: false,
    online: true,
    wifiOnly: false,
    onWifi: true,
    credentialReady: true,
    onlineBlocked: false
  )
  private var storageFailed = false
  private var recordedFailures: [(SyncPauseReason, String)] = []

  override func setUpWithError() throws {
    queue = try DatabaseQueue()
    try VescapeDatabase.migrator.migrate(queue)
    fence = DatabaseReplacementFence()
    store = SyncStore(databaseProvider: { [unowned self] in self.queue }, fence: fence)
    server = FakeSyncServer()
    nowMs = 10_000
    storageFailed = false
    recordedFailures = []
    env = SyncEnvironment(
      ridingSamples: false,
      online: true,
      wifiOnly: false,
      onWifi: true,
      credentialReady: true,
      onlineBlocked: false
    )
  }

  override func tearDownWithError() throws {
    queue = nil
  }

  private func coordinator() -> SyncCoordinator {
    let srv = server!
    return SyncCoordinator(
      store: store,
      transportProvider: { srv },
      environmentProvider: { [unowned self] in
        let wifiOnly = (try? self.store.readSyncWifiOnly()) ?? false
        return SyncEnvironment(
          ridingSamples: self.env.ridingSamples,
          online: self.env.online,
          wifiOnly: wifiOnly,
          onWifi: self.env.onWifi,
          credentialReady: self.env.credentialReady,
          onlineBlocked: self.env.onlineBlocked
        )
      },
      clock: { [unowned self] in self.nowMs },
      storageFailed: { [unowned self] in self.storageFailed },
      recordFailure: { [unowned self] reason, detail in self.recordedFailures.append((reason, detail)) }
    )
  }

  func testDrainsEntitiesIncludingTombstonedBoardsAndExcludesLocalOnlyAppSettings() async throws {
    try await queue.write { db in
      try db.execute(sql: "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('units', '\"metric\"', 1000)")
      try db.execute(sql: "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('maintenanceJob.cleanup', '1', 1000)")
      try db.execute(sql: "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('syncWifiOnly', 'false', 1000)")
      try db.execute(sql: "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('syncChoicePrompted', 'true', 1000)")
      try db.execute(sql: "INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'Tombstoned', NULL, 500, 900)")
      try db.execute(sql: "INSERT INTO board_settings (board_id, key, value_json, updated_at) VALUES ('board-1', 'topSpeedKmh', '42', 1000)")
      try db.execute(sql: "INSERT INTO sync_actions (target, board_id, entity_id, scope, start_ms, end_ms, deleted_at) VALUES ('favorite', NULL, 'fav-1', NULL, NULL, NULL, 1100)")
    }

    let coord = coordinator()
    let pass = await coord.drainOnce()
    XCTAssertEqual(pass, .sent(rowCount: 4, morePending: false))

    let batch = try XCTUnwrap(server.receivedBatches.first)
    let appSettings = try XCTUnwrap(batch["appSettings"] as? [[String: Any]])
    XCTAssertEqual(appSettings.count, 1)
    XCTAssertEqual(appSettings[0]["key"] as? String, "units")
    let boards = try XCTUnwrap(batch["boards"] as? [[String: Any]])
    XCTAssertEqual((boards[0]["deletedAt"] as? NSNumber)?.int64Value, 900)
    XCTAssertEqual((batch["boardSettings"] as? [Any])?.count, 1)
    XCTAssertEqual((batch["deleteActions"] as? [Any])?.count, 1)
    XCTAssertEqual(try store.pendingCount(), 0)
    XCTAssertEqual(coord.statusSnapshot().activity, .upToDate)
  }

  func testMidFlightRestoreDropsCursorCommitViaFence() async throws {
    try await queue.write { db in
      try db.execute(sql: "INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
    }
    server.handler = { [unowned self] json in
      self.fence.fence {}
      return self.server.acceptAll(json)
    }

    let coord = coordinator()
    let pass = await coord.drainOnce()
    XCTAssertEqual(pass, .idle)
    XCTAssertEqual(try store.readCursor(.boards), 0)
    XCTAssertEqual(try store.pendingCount(), 1)
  }

  func testCursorAdvancesOnlyToSentRowsWhenNewWritesArriveMidFlight() async throws {
    try await queue.write { db in
      try db.execute(sql: "INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
    }
    server.handler = { [unowned self] json in
      try! self.queue.write { db in
        try db.execute(sql: "INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-2', 'XR', NULL, 600, NULL)")
      }
      return self.server.acceptAll(json)
    }

    let coord = coordinator()
    let first = await coord.drainOnce()
    XCTAssertEqual(first, .sent(rowCount: 1, morePending: true))
    XCTAssertEqual(try store.pendingCount(), 1)

    server.handler = nil
    let second = await coord.drainOnce()
    XCTAssertEqual(second, .sent(rowCount: 1, morePending: false))
    XCTAssertEqual(try store.pendingCount(), 0)
  }

  func test413Shrinks429RetryAfter5xxBackoffAnd409PausesWithDiagnostic() async throws {
    try await queue.write { db in
      try db.execute(sql: "INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
      try db.execute(sql: "INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-2', 'XR', NULL, 600, NULL)")
    }

    let coord = coordinator()

    server.handler = { _ in .tooLarge }
    let r1 = await coord.drainOnce()
    XCTAssertEqual(r1, .retry)

    server.handler = { _ in .rateLimited(retryAfterMs: 45_000) }
    let r2 = await coord.drainOnce()
    XCTAssertEqual(r2, .waiting(atMs: nowMs + 45_000))
    nowMs += 45_000

    server.handler = { _ in .transient("http 503") }
    let r3 = await coord.drainOnce()
    XCTAssertEqual(r3, .waiting(atMs: nowMs + 30_000))
    nowMs += 30_000
    let r4 = await coord.drainOnce()
    XCTAssertEqual(r4, .waiting(atMs: nowMs + 60_000))
    nowMs += 60_000

    server.handler = { _ in .invalid(status: 409, error: "dependency-conflict") }
    let r5 = await coord.drainOnce()
    XCTAssertEqual(r5, .paused(.protocol))
    XCTAssertEqual(recordedFailures.count, 1)
    XCTAssertEqual(recordedFailures[0].0, .protocol)
    XCTAssertEqual(recordedFailures[0].1, "409:dependency-conflict")
  }

  func testSyncWifiOnlyGatesCellularAndResumesOnWifi() async throws {
    try await queue.write { db in
      try db.execute(sql: "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('syncWifiOnly', 'true', 1000)")
      try db.execute(sql: "INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
    }
    env = SyncEnvironment(
      ridingSamples: false,
      online: true,
      wifiOnly: false,
      onWifi: false,
      credentialReady: true,
      onlineBlocked: false
    )

    let coord = coordinator()
    let waiting = await coord.drainOnce()
    guard case .waiting = waiting else { return XCTFail("Expected waiting") }
    XCTAssertEqual(coord.statusSnapshot().activity, .waitingForWifi)
    XCTAssertTrue(server.receivedBatches.isEmpty)

    env = SyncEnvironment(
      ridingSamples: false,
      online: true,
      wifiOnly: false,
      onWifi: true,
      credentialReady: true,
      onlineBlocked: false
    )
    let sent = await coord.drainOnce()
    XCTAssertEqual(sent, .sent(rowCount: 1, morePending: false))
    XCTAssertEqual(server.receivedBatches.count, 1)
  }

  func testAccountSwitchResetsBindingAndCursorsAndDeletionTeardownClearsBinding() async throws {
    try await queue.write { db in
      try db.execute(sql: "INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
    }

    let coord = coordinator()
    try await coord.onCredentialProvisioned(accountId: "acc-1", serverBaseUrl: "https://api.vescape.app")
    coord.stop()
    XCTAssertEqual(try store.readBinding(), SyncBinding(accountId: "acc-1", serverBaseUrl: "https://api.vescape.app", boundAt: nowMs))
    let firstSent = await coord.drainOnce()
    XCTAssertEqual(firstSent, .sent(rowCount: 1, morePending: false))
    XCTAssertGreaterThan(try store.readCursor(.boards), 0)

    try await coord.onCredentialProvisioned(accountId: "acc-2", serverBaseUrl: "https://api.vescape.app")
    coord.stop()
    XCTAssertEqual(try store.readBinding()?.accountId, "acc-2")
    XCTAssertEqual(try store.readCursor(.boards), 0)
    XCTAssertEqual(try store.pendingCount(), 1)

    try await coord.teardownForAccountDeletion()
    XCTAssertNil(try store.readBinding())
    XCTAssertEqual(try store.readCursor(.boards), 0)
    let afterDelete = await coord.drainOnce()
    XCTAssertEqual(afterDelete, .idle)
    XCTAssertTrue(recordedFailures.isEmpty)
  }

  func testSkipsDrainWhenRecordingStorageFailureIsActive() async throws {
    try await queue.write { db in
      try db.execute(sql: "INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
    }
    storageFailed = true
    let coord = coordinator()
    let pass = await coord.drainOnce()
    XCTAssertEqual(pass, .idle)
    XCTAssertTrue(server.receivedBatches.isEmpty)
  }
}
