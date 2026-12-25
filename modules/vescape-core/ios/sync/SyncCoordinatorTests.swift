import Foundation
import GRDB
import VescapeCore
import XCTest

@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/sync/SyncCoordinatorTest.kt
final class SyncCoordinatorTests: XCTestCase {
  private final class FakeSyncServer: SyncTransport, @unchecked Sendable {
    struct PullRequest: Equatable {
      let tier: SyncTier
      let afterSeq: Int64
      let limit: Int
      let replicaId: String?
    }

    var receivedBatches: [[String: Any]] = []
    var handler: (([String: Any]) -> SyncResponse)?
    var sendReplicaIds: [String?] = []
    var pullRequests: [PullRequest] = []
    var pullPages: [SyncTier: [SyncResponse]] = [:]
    var calls: [String] = []
    var onPull: (() -> Void)?
    var onDelete: (SyncDeleteScope) -> SyncResponse = { _ in .accepted("{}") }

    func send(_ body: String, replicaId: String?) async -> SyncResponse {
      let data = body.data(using: .utf8) ?? Data()
      let json = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
      receivedBatches.append(json)
      sendReplicaIds.append(replicaId)
      calls.append("push")
      if let handler { return handler(json) }
      return acceptAll(json)
    }

    func pull(tier: SyncTier, afterSeq: Int64, limit: Int, replicaId: String?) async -> SyncResponse {
      pullRequests.append(PullRequest(tier: tier, afterSeq: afterSeq, limit: limit, replicaId: replicaId))
      calls.append("pull:\(tier.wire)")
      onPull?()
      if var queued = pullPages[tier], !queued.isEmpty {
        let next = queued.removeFirst()
        pullPages[tier] = queued
        return next
      }
      return .accepted(pullPage(tier, nextSeq: afterSeq, hasMore: false))
    }

    func deleteCopy(_ scope: SyncDeleteScope) async -> SyncResponse {
      calls.append("delete:\(scope.rawValue)")
      return onDelete(scope)
    }

    func queuePull(_ tier: SyncTier, _ pages: String...) {
      pullPages[tier, default: []].append(contentsOf: pages.map { .accepted($0) })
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
  private var pulled: [SyncPullResult] = []
  private var recordedFailures: [(SyncPauseReason, String)] = []
  private var drains: [SyncDrainReport] = []
  private var drainsEnded = 0

  override func setUpWithError() throws {
    let database = try DatabaseQueue()
    try VescapeDatabase.migrator.migrate(database)
    queue = database
    fence = DatabaseReplacementFence()
    store = SyncStore(databaseProvider: { database }, fence: fence)
    server = FakeSyncServer()
    nowMs = 10_000
    storageFailed = false
    pulled = []
    recordedFailures = []
    drains = []
    drainsEnded = 0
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
          onlineBlocked: self.env.onlineBlocked,
          syncEnabled: (try? self.store.readSyncEnabled()) ?? true,
          ridesSyncEnabled: (try? self.store.readSyncRidesEnabled()) ?? false,
          placesSyncEnabled: (try? self.store.readSyncPlacesEnabled()) ?? false,
          accountId: self.env.accountId,
          serverBaseUrl: self.env.serverBaseUrl
        )
      },
      clock: { [unowned self] in self.nowMs },
      storageFailed: { [unowned self] in self.storageFailed },
      recordFailure: { [unowned self] reason, detail in self.recordedFailures.append((reason, detail)) },
      onPulled: { [unowned self] result in self.pulled.append(result) },
      onDrainEnded: { [unowned self] in self.drainsEnded += 1 },
      recordDrain: { [unowned self] report in self.drains.append(report) }
    )
  }

  private func boundCoordinator(accountId: String = "acc-1") throws -> (SyncCoordinator, String) {
    setAccount(accountId)
    let binding = try store.bindAccount(accountId: accountId, serverBaseUrl: "https://api.vescape.app", nowMs: 1_000).binding
    return (coordinator(), binding.replicaId)
  }

  private func setAccount(_ accountId: String) {
    env = SyncEnvironment(
      ridingSamples: env.ridingSamples,
      online: env.online,
      wifiOnly: env.wifiOnly,
      onWifi: env.onWifi,
      credentialReady: env.credentialReady,
      onlineBlocked: env.onlineBlocked,
      accountId: accountId,
      serverBaseUrl: "https://api.vescape.app"
    )
  }

  private func appSettingJson(_ key: String) throws -> String? {
    try queue.read { db in
      try String.fetchOne(db, sql: "SELECT value_json FROM app_settings WHERE key = ?", arguments: [key])
    }
  }

  private func setNetwork(online: Bool? = nil, onWifi: Bool? = nil) {
    env = SyncEnvironment(
      ridingSamples: env.ridingSamples,
      online: online ?? env.online,
      wifiOnly: env.wifiOnly,
      onWifi: onWifi ?? env.onWifi,
      credentialReady: env.credentialReady,
      onlineBlocked: env.onlineBlocked,
      accountId: env.accountId,
      serverBaseUrl: env.serverBaseUrl
    )
  }

  private func enableRidesSync() throws {
    try store.writeSyncRidesEnabled(true, nowMs: 1000)
  }

  private func rememberServerWithoutBases() async throws {
    try await queue.write { try $0.execute(sql: SyncSchema.writeChunkBaseSql(false)) }
  }

  private func insertAction(_ target: String) async throws {
    try await queue.write { db in
      try db.execute(
        sql: "INSERT INTO sync_actions (target, board_id, entity_id, scope, start_ms, end_ms, deleted_at) VALUES (?, 'board-1', ?, 'board', 0, 1000, 1000)",
        arguments: [target, "\(target)-1"]
      )
    }
  }

  private func remainingActionTargets() async throws -> [String] {
    try await queue.read { db in
      try String.fetchAll(db, sql: "SELECT target FROM sync_actions ORDER BY id")
    }
  }

  private func sentActionTargets() -> [String] {
    server.receivedBatches.flatMap { batch in
      ((batch["deleteActions"] as? [[String: Any]]) ?? []).compactMap { $0["target"] as? String }
    }
  }

  private func batchKeys(_ batch: [String: Any]?) -> Set<String> {
    Set((batch ?? [:]).keys)
  }

  private func insertRideRows(boardId: String) async throws {
    try await queue.write { db in
      try db.execute(sql: "INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES (?, 'GT', NULL, 500, NULL)", arguments: [boardId])
      try db.execute(sql: "INSERT INTO board_settings (board_id, key, value_json, updated_at) VALUES (?, 'topSpeedKmh', '42', 1000)", arguments: [boardId])
      try db.execute(sql: "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('units', '\"metric\"', 1000)")
      let boardKey = try XCTUnwrap(try Int64.fetchOne(db, sql: "SELECT key FROM boards WHERE id = ?", arguments: [boardId]))
      try db.execute(
        sql: "INSERT INTO telemetry_chunks (board_key, minute_start_ms, codec_version, sample_count, first_at_ms, last_at_ms, payload) VALUES (?, 60000, 1, 3, 60100, 89900, ?)",
        arguments: [boardKey, Data([1, 2, 3])]
      )
      try db.execute(
        sql: "INSERT INTO ride_track_points (board_key, fix_at_ms, latitude_e7, longitude_e7) VALUES (?, 60500, 511236615, 170112050)",
        arguments: [boardKey]
      )
      try db.execute(
        sql: """
          INSERT INTO favorites (id, board_id, name, start_ms, end_ms, created_at, updated_at, sample_count, gps_point_count,
            distance_cm, moving_duration_ms, avg_speed_centi_kmh, max_speed_centi_kmh, battery_used_wh_milli)
          VALUES ('fav-1', ?, 'Loop', 60000, 90000, 1000, 1000, 3, 1, 1200, 30000, 1500, 2500, 100)
          """,
        arguments: [boardId]
      )
      try db.execute(
        sql: "INSERT INTO places (id, preset, name, icon, center_latitude_e7, center_longitude_e7, privacy_zone_enabled, privacy_radius_meters, created_at, updated_at) VALUES ('zone-1', 'home', 'Home', 'home', 511236615, 170112050, 1, 200, 1000, 1000)"
      )
    }
  }

  func testDrainsEntitiesIncludingTombstonedBoardsAndExcludesLocalOnlyAppSettings() async throws {
    try await queue.write { db in
      try db.execute(sql: "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('units', '\"metric\"', 1000)")
      try db.execute(sql: "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('maintenanceJob.cleanup', '1', 1000)")
      try db.execute(sql: "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('syncWifiOnly', 'false', 1000)")
      try db.execute(sql: "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('syncRidesEnabled', 'true', 1000)")
      try db.execute(sql: "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('syncRidesBannerDismissed', 'true', 1000)")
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

  func test413Shrinks429RetryAfter5xxAnd409BackoffAnd400PausesWithDiagnostic() async throws {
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
    server.handler = { _ in SyncPolicy.classifyHttp(status: 409, body: #"{"error":"dependency-conflict"}"#) }
    let r4 = await coord.drainOnce()
    XCTAssertEqual(r4, .waiting(atMs: nowMs + 60_000))
    nowMs += 60_000

    server.handler = { _ in .invalid(status: 400, error: "invalid-request") }
    let r5 = await coord.drainOnce()
    XCTAssertEqual(r5, .paused(.protocol))
    XCTAssertEqual(recordedFailures.count, 1)
    XCTAssertEqual(recordedFailures[0].0, .protocol)
    XCTAssertEqual(recordedFailures[0].1, "400:invalid-request")
  }

  func testCoreTablesAndPlacesSyncOnCellularWithWifiOnlyWhileRidesAndFavoritesWaitForWifi() async throws {
    let boardId = "6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f"
    try await insertRideRows(boardId: boardId)
    try enableRidesSync()
    try store.writeSyncPlacesEnabled(true, nowMs: 1000)
    try store.writeSyncWifiOnly(true, nowMs: 1000)
    setNetwork(onWifi: false)

    let coord = coordinator()
    let corePass = await coord.drainOnce()
    XCTAssertEqual(corePass, .sent(rowCount: 4, morePending: false))
    XCTAssertEqual(server.receivedBatches.count, 1)
    XCTAssertEqual(batchKeys(server.receivedBatches.first), ["appSettings", "boards", "boardSettings", "places"])

    let gated = await coord.drainOnce()
    guard case .waiting = gated else { return XCTFail("Expected waiting for wifi") }
    XCTAssertEqual(server.receivedBatches.count, 1)
    let waiting = coord.statusSnapshot()
    XCTAssertEqual(waiting.activity, .waitingForWifi)
    XCTAssertEqual(waiting.pendingRows, 3)
    XCTAssertEqual(waiting.pendingBytes, try store.pendingSummary([.rides]).pendingBytes)

    setNetwork(onWifi: true)
    let ridesPass = await coord.drainOnce()
    XCTAssertEqual(ridesPass, .sent(rowCount: 3, morePending: false))
    XCTAssertEqual(batchKeys(server.receivedBatches.last), ["favorites", "telemetryChunks", "rideTrackPoints"])
    XCTAssertEqual(try store.pendingCount(), 0)
    XCTAssertEqual(coord.statusSnapshot().activity, .upToDate)
  }

  func testSyncOffKeepsChangesOnThePhoneAndTurningItBackOnSendsThem() async throws {
    try await queue.write { db in
      try db.execute(sql: "INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
    }
    let coord = coordinator()

    let off = try await coord.setSyncEnabled(false)
    XCTAssertFalse(off.syncEnabled)
    XCTAssertFalse(try store.readSyncEnabled())
    XCTAssertEqual(off.activity, .off)
    XCTAssertEqual(off.pendingRows, 1)
    let idle = await coord.drainOnce()
    guard case .waiting = idle else { return XCTFail("Expected waiting with sync off") }
    XCTAssertTrue(server.receivedBatches.isEmpty)

    let on = try await coord.setSyncEnabled(true)
    XCTAssertTrue(on.syncEnabled)
    let sent = await coord.drainOnce()
    XCTAssertEqual(sent, .sent(rowCount: 1, morePending: false))
    XCTAssertEqual(server.receivedBatches.count, 1)
  }

  func testRidesSyncOffUploadsOnlyCoreTablesExcludesRidesFromPendingAndEnablingItUploadsRides() async throws {
    let boardId = "6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f"
    try await insertRideRows(boardId: boardId)
    setNetwork(onWifi: false)

    let coord = coordinator()
    let initial = await coord.refreshStatus()
    XCTAssertFalse(initial.ridesSyncEnabled)
    XCTAssertEqual(initial.pendingRows, 3)
    XCTAssertEqual(initial.pendingBytes, try store.pendingSummary([.core]).pendingBytes)

    let corePass = await coord.drainOnce()
    XCTAssertEqual(corePass, .sent(rowCount: 3, morePending: false))
    let idle = await coord.drainOnce()
    guard case .waiting = idle else { return XCTFail("Expected waiting after core sync") }
    XCTAssertEqual(server.receivedBatches.count, 1)
    let upToDate = coord.statusSnapshot()
    XCTAssertEqual(upToDate.activity, .upToDate)
    XCTAssertEqual(upToDate.pendingRows, 0)
    XCTAssertEqual(try store.readCursor(.favorites), 0)
    XCTAssertEqual(try store.readCursor(.places), 0)
    XCTAssertEqual(try store.readCursor(.telemetryChunks), 0)
    XCTAssertEqual(try store.readCursor(.rideTrackPoints), 0)
    XCTAssertEqual(try store.pendingCount([.rides]), 3)

    let enabled = try await coord.setRidesSyncEnabled(true)
    XCTAssertTrue(enabled.ridesSyncEnabled)
    XCTAssertTrue(try store.readSyncRidesEnabled())
    XCTAssertEqual(enabled.pendingRows, 3)
    XCTAssertEqual(enabled.activity, .syncing)
    let ridesWakeAtMs = await coord.drainBurst()
    XCTAssertEqual(ridesWakeAtMs, nowMs + SyncPolicy.idleIntervalMs)
    XCTAssertEqual(batchKeys(server.receivedBatches.last), ["favorites", "telemetryChunks", "rideTrackPoints"])
    XCTAssertEqual(try store.readCursor(.places), 0)

    try await queue.write { db in
      try db.execute(sql: "UPDATE favorites SET name = 'Renamed', updated_at = 2000 WHERE id = 'fav-1'")
    }
    let disabled = try await coord.setRidesSyncEnabled(false)
    XCTAssertFalse(disabled.ridesSyncEnabled)
    XCTAssertEqual(disabled.pendingRows, 0)
    XCTAssertEqual(disabled.activity, .upToDate)
    let afterDisable = await coord.drainOnce()
    guard case .waiting = afterDisable else { return XCTFail("Expected waiting with rides off") }
    XCTAssertEqual(server.receivedBatches.count, 2)
    XCTAssertEqual(try store.pendingCount([.rides]), 1)
  }

  private func syncedCoordinator() async throws -> SyncCoordinator {
    try await insertRideRows(boardId: "6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f")
    try store.writeSyncRidesEnabled(true, nowMs: 1_000)
    try store.writeSyncPlacesEnabled(true, nowMs: 1_000)
    let coord = coordinator()
    _ = await coord.drainBurst()
    XCTAssertEqual(try store.pendingCount(), 0)
    try await queue.write { db in
      try db.execute(sql: "INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('pull_active', 1)")
      try db.execute(sql: "UPDATE favorites SET sync_seq = 0")
      try db.execute(sql: "UPDATE places SET sync_seq = 0")
      try db.execute(sql: "UPDATE ride_track_points SET pulled = 1")
      try db.execute(sql: "UPDATE sync_sequences SET value = 0 WHERE name = 'pull_active'")
    }
    server.receivedBatches.removeAll()
    server.calls.removeAll()
    return coord
  }

  private func sentTables() -> Set<String> {
    Set(server.receivedBatches.flatMap(\.keys))
  }

  private func assertDeleteFails(_ coord: SyncCoordinator, line: UInt = #line) async {
    do {
      _ = try await coord.deleteServerCopy(.all)
      XCTFail("Expected the delete to fail", line: line)
    } catch {
      XCTAssertTrue(error is SyncDeleteError, line: line)
    }
  }

  func testDeletingRidesFromTheServerTurnsRidesOffFirstKeepsCoreSyncingAndLetsThemUploadAgain() async throws {
    let coord = try await syncedCoordinator()
    var ridesOnDuringDelete = true
    var activityDuringDelete: SyncActivity?
    server.onDelete = { [unowned self] _ in
      ridesOnDuringDelete = (try? self.store.readSyncRidesEnabled()) ?? true
      activityDuringDelete = coord.statusSnapshot().activity
      return .accepted("{}")
    }

    let after = try await coord.deleteServerCopy(.rides)

    XCTAssertFalse(ridesOnDuringDelete)
    XCTAssertEqual(activityDuringDelete, .deleting)
    XCTAssertEqual(server.calls, ["delete:rides"])
    XCTAssertFalse(after.ridesSyncEnabled)
    XCTAssertTrue(after.placesSyncEnabled)
    XCTAssertTrue(after.syncEnabled)
    XCTAssertEqual(after.pendingRows, 0)
    _ = await coord.drainBurst()
    XCTAssertTrue(server.receivedBatches.isEmpty)

    try await coord.setRidesSyncEnabled(true)
    _ = await coord.drainBurst()
    XCTAssertEqual(sentTables(), ["favorites", "telemetryChunks", "rideTrackPoints"])
  }

  func testDeletingPlacesFromTheServerTurnsPlacesOffKeepsRidesSyncingAndLetsThemUploadAgain() async throws {
    let coord = try await syncedCoordinator()

    let after = try await coord.deleteServerCopy(.places)

    XCTAssertEqual(server.calls, ["delete:places"])
    XCTAssertFalse(after.placesSyncEnabled)
    XCTAssertFalse(try store.readSyncPlacesEnabled())
    XCTAssertTrue(after.ridesSyncEnabled)
    XCTAssertTrue(after.syncEnabled)
    XCTAssertEqual(after.pendingRows, 0)
    _ = await coord.drainBurst()
    XCTAssertTrue(server.receivedBatches.isEmpty)

    try await coord.setPlacesSyncEnabled(true)
    _ = await coord.drainBurst()
    XCTAssertEqual(sentTables(), ["places"])
  }

  func testDeletingEverythingFromTheServerTurnsSyncOffAndTurningItOnUploadsCoreWithoutRides() async throws {
    let coord = try await syncedCoordinator()

    let after = try await coord.deleteServerCopy(.all)

    XCTAssertEqual(server.calls, ["delete:all"])
    XCTAssertEqual(after.activity, .off)
    XCTAssertFalse(after.syncEnabled)
    XCTAssertFalse(after.ridesSyncEnabled)
    XCTAssertFalse(after.placesSyncEnabled)
    XCTAssertNil(after.lastSyncedAtMs)
    XCTAssertNil(try store.readLastSyncedAtMs())
    _ = await coord.drainBurst()
    XCTAssertTrue(server.receivedBatches.isEmpty)

    try await coord.setSyncEnabled(true)
    _ = await coord.drainBurst()
    XCTAssertEqual(sentTables(), ["appSettings", "boards", "boardSettings"])
  }

  func testAFailedServerDeleteLeavesSyncOffAndAnOfflineOneChangesNothing() async throws {
    let coord = try await syncedCoordinator()

    setNetwork(online: false)
    await assertDeleteFails(coord)
    XCTAssertTrue(server.calls.isEmpty)
    XCTAssertTrue(try store.readSyncEnabled())
    XCTAssertTrue(try store.readSyncRidesEnabled())

    setNetwork(online: true)
    server.onDelete = { _ in .transient("network") }
    await assertDeleteFails(coord)
    XCTAssertEqual(server.calls, ["delete:all"])
    XCTAssertFalse(try store.readSyncEnabled())
    XCTAssertEqual(coord.statusSnapshot().activity, .off)
  }

  func testMixedCoreAndRidesSyncActionsNeitherBlockNorDropEachOtherAcrossRidesToggles() async throws {
    try await insertAction("favorite")
    try await insertAction("board")
    try await insertAction("telemetryRange")
    try await insertAction("alert")

    let coord = coordinator()
    let corePass = await coord.drainOnce()
    XCTAssertEqual(corePass, .sent(rowCount: 2, morePending: false))
    XCTAssertEqual(sentActionTargets(), ["board", "alert"])
    let remainingAfterCore = try await remainingActionTargets()
    XCTAssertEqual(remainingAfterCore, ["favorite", "telemetryRange"])
    XCTAssertEqual(try store.pendingCount([.core]), 0)
    XCTAssertEqual(try store.pendingCount([.rides]), 2)
    XCTAssertEqual(try store.readActionCursor(.rides), 0)
    XCTAssertEqual(coord.statusSnapshot().activity, .upToDate)

    _ = try await coord.setRidesSyncEnabled(true)
    let ridesPass = await coord.drainOnce()
    XCTAssertEqual(ridesPass, .sent(rowCount: 2, morePending: false))
    XCTAssertEqual(sentActionTargets(), ["board", "alert", "favorite", "telemetryRange"])
    let remainingAfterRides = try await remainingActionTargets()
    XCTAssertEqual(remainingAfterRides, ["telemetryRange"], "the range waits for a finished rides pull")
    XCTAssertEqual(try store.pendingCount([.rides]), 0)

    _ = try await coord.setRidesSyncEnabled(false)
    try await insertAction("place")
    try await insertAction("tuneProfile")
    let offPass = await coord.drainOnce()
    XCTAssertEqual(offPass, .sent(rowCount: 1, morePending: false))
    XCTAssertEqual(sentActionTargets().last, "tuneProfile")
    let remainingWhileOff = try await remainingActionTargets()
    XCTAssertEqual(remainingWhileOff, ["telemetryRange", "place"])

    _ = try await coord.setPlacesSyncEnabled(true)
    try await insertAction("accessory")
    let onPass = await coord.drainOnce()
    XCTAssertEqual(onPass, .sent(rowCount: 2, morePending: false))
    XCTAssertEqual(Array(sentActionTargets().suffix(2)), ["place", "accessory"])
    let remainingAtEnd = try await remainingActionTargets()
    XCTAssertEqual(remainingAtEnd, ["telemetryRange"])
    XCTAssertEqual(try store.pendingCount(), 0)
  }

  func testAccountSwitchResetsBindingAndCursorsAndDeletionTeardownClearsBinding() async throws {
    try await queue.write { db in
      try db.execute(sql: "INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
    }

    let coord = coordinator()
    env = SyncEnvironment(
      ridingSamples: false,
      online: false,
      wifiOnly: false,
      onWifi: true,
      credentialReady: true,
      onlineBlocked: false
    )
    try await coord.onCredentialProvisioned(accountId: "acc-1", serverBaseUrl: "https://api.vescape.app")
    coord.stop()
    try assertBinding("acc-1")
    env = SyncEnvironment(
      ridingSamples: false,
      online: true,
      wifiOnly: false,
      onWifi: true,
      credentialReady: true,
      onlineBlocked: false
    )
    let firstSent = await coord.drainOnce()
    XCTAssertEqual(firstSent, .sent(rowCount: 1, morePending: false))
    XCTAssertGreaterThan(try store.readCursor(.boards), 0)

    env = SyncEnvironment(
      ridingSamples: false,
      online: false,
      wifiOnly: false,
      onWifi: true,
      credentialReady: true,
      onlineBlocked: false
    )
    try await coord.onCredentialProvisioned(accountId: "acc-2", serverBaseUrl: "https://api.vescape.app")
    coord.stop()
    XCTAssertEqual(try store.readBinding()?.accountId, "acc-2")
    XCTAssertGreaterThan(try store.readCursor(.boards), 0)
    XCTAssertEqual(try store.pendingCount(), 0)
    XCTAssertFalse(try store.readSyncRidesEnabled())

    try await coord.teardownForAccountDeletion()
    XCTAssertNil(try store.readBinding())
    XCTAssertGreaterThan(try store.readCursor(.boards), 0)
    XCTAssertEqual(try store.pendingCount(), 0)
    env = SyncEnvironment(
      ridingSamples: false,
      online: true,
      wifiOnly: false,
      onWifi: true,
      credentialReady: true,
      onlineBlocked: false
    )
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

  func testUploadsAllFiveTelemetryTablesWithTelemetryRangeActionsAndProgress() async throws {
    try await rememberServerWithoutBases()
    try enableRidesSync()
    let boardId = "6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f"
    try await queue.write { db in
      try db.execute(sql: "INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES (?, 'GT', NULL, 500, NULL)", arguments: [boardId])
      let boardKey = try XCTUnwrap(try Int64.fetchOne(db, sql: "SELECT key FROM boards WHERE id = ?", arguments: [boardId]))
      try db.execute(
        sql: """
          INSERT INTO telemetry_chunks (board_key, minute_start_ms, codec_version, sample_count, first_at_ms, last_at_ms, payload)
          VALUES (?, 60000, 1, 3, 60100, 89900, ?)
          """,
        arguments: [boardKey, Data("VESCAPE".utf8)]
      )
      try db.execute(
        sql: """
          INSERT INTO ride_track_points (board_key, fix_at_ms, latitude_e7, longitude_e7, accuracy_cm, gps_speed_centi_mps, bearing_centi_deg, altitude_cm)
          VALUES (?, 60500, 511236615, 170112050, 510, 931, 14890, 16000)
          """,
        arguments: [boardKey]
      )
      try db.execute(
        sql: """
          INSERT INTO telemetry_minute_buckets (
            bucket_start_ms, board_id, sample_count, first_sample_at_ms, last_sample_at_ms, sum_abs_speed_centi_kmh,
            moving_speed_sample_count, sum_moving_abs_speed_centi_kmh, max_abs_speed_centi_kmh, min_battery_voltage_mv,
            max_motor_current_abs_ma, max_battery_current_abs_ma, battery_used_wh_milli, battery_regen_wh_milli,
            max_duty_abs_permille, first_odometer_cm, last_odometer_cm, gps_point_count, precise_gps_point_count,
            gps_distance_cm, max_gps_speed_centi_mps, max_temp_mosfet_deci_c, max_temp_motor_deci_c,
            first_latitude_e7, first_longitude_e7, first_moving_at_ms, last_moving_at_ms, route_preview
          ) VALUES (60000, ?, 30, 60100, 89900, 111240, 28, 110000, 3708, 76500, 6900, 2500, 12400, 900,
            690, 257393, 289112, 25, 20, 31719, 931, 320, 280, 511236615, 170112050, 60200, 89800, '_p~iF~ps|U_ulLnnqC')
          """,
        arguments: [boardId]
      )
      try db.execute(
        sql: "INSERT INTO telemetry_markers (occurred_at_ms, elapsed_realtime_ms, type, board_id, message, gap_ms) VALUES (61000, 60000, 'recording-started', '', NULL, NULL)"
      )
      try db.execute(
        sql: "INSERT INTO diagnostic_events (occurred_at_ms, elapsed_realtime_ms, event_name, operation, phase, board_id, message, properties_json) VALUES (1000, 60000, 'ble_connect', 'connect', 'start', '', NULL, '{\"rssi\":-60}')"
      )
      try db.execute(
        sql: "INSERT INTO sync_actions (target, board_id, entity_id, scope, start_ms, end_ms, deleted_at) VALUES ('telemetryRange', ?, NULL, 'board', 500000, 560000, 700000)",
        arguments: [boardId]
      )
    }

    let beforeSummary = try store.pendingSummary()
    XCTAssertEqual(beforeSummary.pendingRows, 7)
    XCTAssertGreaterThan(beforeSummary.pendingBytes, 0)

    var snapshots: [SyncStatusSnapshot] = []
    let coord = coordinator()
    let unsub = coord.addListener { snapshots.append($0) }
    let pass = await coord.drainOnce()
    unsub()

    XCTAssertEqual(pass, .sent(rowCount: 7, morePending: false))
    XCTAssertTrue(snapshots.contains { $0.syncing && $0.totalRows == 7 && $0.pendingRows == 6 && $0.pendingBytes > 0 && $0.pendingBytes < beforeSummary.pendingBytes })

    let batch = try XCTUnwrap(server.receivedBatches.first)
    let chunk = try XCTUnwrap((batch["telemetryChunks"] as? [[String: Any]])?.first)
    XCTAssertEqual(chunk["boardId"] as? String, boardId)
    XCTAssertEqual(chunk["payload"] as? String, "VkVTQ0FQRQ==")
    XCTAssertGreaterThan((chunk["updatedAt"] as? NSNumber)?.int64Value ?? 0, 0)

    let track = try XCTUnwrap((batch["rideTrackPoints"] as? [[String: Any]])?.first)
    XCTAssertEqual(track["boardId"] as? String, boardId)
    XCTAssertEqual((track["fixAtMs"] as? NSNumber)?.int64Value, 60500)

    let bucket = try XCTUnwrap((batch["telemetryMinuteBuckets"] as? [[String: Any]])?.first)
    XCTAssertEqual(bucket["boardId"] as? String, boardId)
    XCTAssertEqual(bucket["routePreview"] as? String, "_p~iF~ps|U_ulLnnqC")
    XCTAssertGreaterThan((bucket["updatedAt"] as? NSNumber)?.int64Value ?? 0, 0)

    let marker = try XCTUnwrap((batch["telemetryMarkers"] as? [[String: Any]])?.first)
    XCTAssertTrue(marker["boardId"] is NSNull)

    let diagnostic = try XCTUnwrap((batch["diagnosticEvents"] as? [[String: Any]])?.first)
    XCTAssertTrue(diagnostic["boardId"] is NSNull)

    let action = try XCTUnwrap((batch["deleteActions"] as? [[String: Any]])?.first)
    XCTAssertEqual(action["target"] as? String, "telemetryRange")
    XCTAssertEqual(action["scope"] as? String, "board")
    XCTAssertEqual(action["boardId"] as? String, boardId)

    XCTAssertGreaterThan(try store.readCursor(.diagnosticEvents), 0)
    XCTAssertEqual(try store.pendingCount(), 0)
    XCTAssertEqual(try store.pendingSummary().pendingBytes, 0)
  }

  func testSkipsUnownedChunksTracksAndBucketsWithoutStallingCursors() async throws {
    try await rememberServerWithoutBases()
    try enableRidesSync()
    let boardId = "6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f"
    try await queue.write { db in
      try db.execute(
        sql: "INSERT INTO telemetry_chunks (board_key, minute_start_ms, codec_version, sample_count, first_at_ms, last_at_ms, payload) VALUES (NULL, 60000, 1, 2, 60100, 60200, ?)",
        arguments: [Data([1, 2, 3])]
      )
      try db.execute(
        sql: "INSERT INTO ride_track_points (board_key, fix_at_ms, latitude_e7, longitude_e7) VALUES (NULL, 60500, 511236615, 170112050)"
      )
      try db.execute(
        sql: """
          INSERT INTO telemetry_minute_buckets (
            bucket_start_ms, board_id, sample_count, first_sample_at_ms, last_sample_at_ms, sum_abs_speed_centi_kmh,
            max_abs_speed_centi_kmh, max_motor_current_abs_ma, max_battery_current_abs_ma, battery_used_wh_milli,
            battery_regen_wh_milli, max_duty_abs_permille, gps_point_count, precise_gps_point_count, gps_distance_cm
          ) VALUES (60000, '', 5, 60100, 60200, 1000, 200, 100, 50, 10, 0, 100, 0, 0, 0)
          """
      )
    }

    let coord = coordinator()
    XCTAssertEqual(try store.pendingCount(), 0)
    let waiting = await coord.drainOnce()
    guard case .waiting = waiting else { return XCTFail("Expected waiting") }
    XCTAssertTrue(server.receivedBatches.isEmpty)

    try await queue.write { db in
      try db.execute(sql: "INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES (?, 'GT', NULL, 500, NULL)", arguments: [boardId])
    }
    let boardOnly = await coord.drainOnce()
    XCTAssertEqual(boardOnly, .sent(rowCount: 1, morePending: false))
    XCTAssertGreaterThan(try store.readCursor(.telemetryChunks), 0)
    XCTAssertGreaterThan(try store.readCursor(.rideTrackPoints), 0)
    XCTAssertGreaterThan(try store.readCursor(.telemetryMinuteBuckets), 0)

    try await queue.write { db in
      let boardKey = try XCTUnwrap(try Int64.fetchOne(db, sql: "SELECT key FROM boards WHERE id = ?", arguments: [boardId]))
      try db.execute(
        sql: "INSERT INTO telemetry_chunks (board_key, minute_start_ms, codec_version, sample_count, first_at_ms, last_at_ms, payload) VALUES (?, 120000, 1, 4, 120100, 120400, ?)",
        arguments: [boardKey, Data([4, 5, 6])]
      )
    }
    let ownedPass = await coord.drainOnce()
    XCTAssertEqual(ownedPass, .sent(rowCount: 1, morePending: false))
    let chunkBatch = try XCTUnwrap(server.receivedBatches.last)
    let chunks = try XCTUnwrap(chunkBatch["telemetryChunks"] as? [[String: Any]])
    XCTAssertEqual(chunks.count, 1)
    XCTAssertEqual((chunks[0]["minuteStartMs"] as? NSNumber)?.int64Value, 120000)
  }

  func testReuploadsResealedOrTrimmedChunksViaSyncSeq() async throws {
    try await rememberServerWithoutBases()
    try enableRidesSync()
    let boardId = "6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f"
    var chunkId: Int64 = 0
    try await queue.write { db in
      try db.execute(sql: "INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES (?, 'GT', NULL, 500, NULL)", arguments: [boardId])
      let boardKey = try XCTUnwrap(try Int64.fetchOne(db, sql: "SELECT key FROM boards WHERE id = ?", arguments: [boardId]))
      try db.execute(
        sql: "INSERT INTO telemetry_chunks (board_key, minute_start_ms, codec_version, sample_count, first_at_ms, last_at_ms, payload) VALUES (?, 60000, 1, 10, 60100, 89900, ?)",
        arguments: [boardKey, Data([1, 2, 3, 4])]
      )
      chunkId = try XCTUnwrap(try Int64.fetchOne(db, sql: "SELECT id FROM telemetry_chunks LIMIT 1"))
    }

    let coord = coordinator()
    let initial = await coord.drainOnce()
    XCTAssertEqual(initial, .sent(rowCount: 2, morePending: false))
    let initialCursor = try store.readCursor(.telemetryChunks)

    try await queue.write { db in
      try db.execute(
        sql: "UPDATE telemetry_chunks SET sample_count = 4, last_at_ms = 72000, payload = ? WHERE id = ?",
        arguments: [Data([9, 8]), chunkId]
      )
    }

    XCTAssertEqual(try store.pendingCount(), 1)
    let second = await coord.drainOnce()
    XCTAssertEqual(second, .sent(rowCount: 1, morePending: false))
    XCTAssertGreaterThan(try store.readCursor(.telemetryChunks), initialCursor)
    let reupload = try XCTUnwrap((server.receivedBatches.last?["telemetryChunks"] as? [[String: Any]])?.first)
    XCTAssertEqual((reupload["sampleCount"] as? NSNumber)?.intValue, 4)
    XCTAssertEqual((reupload["lastAtMs"] as? NSNumber)?.int64Value, 72000)
  }

  private func insertOversizedTelemetryChunks(_ count: Int) async throws {
    try enableRidesSync()
    let boardId = "6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f"
    let payload = Data((0..<(18 * 1024)).map { UInt8($0 % 251) })
    try await queue.write { db in
      try db.execute(sql: "INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES (?, 'GT', NULL, 500, NULL)", arguments: [boardId])
      let boardKey = try XCTUnwrap(try Int64.fetchOne(db, sql: "SELECT key FROM boards WHERE id = ?", arguments: [boardId]))
      for i in 0..<count {
        let minuteStart = Int64(60_000 * (i + 1))
        try db.execute(
          sql: "INSERT INTO telemetry_chunks (board_key, minute_start_ms, codec_version, sample_count, first_at_ms, last_at_ms, payload) VALUES (?, ?, 1, 100, ?, ?, ?)",
          arguments: [boardKey, minuteStart, minuteStart + 100, minuteStart + 59_000, payload]
        )
      }
    }
  }

  private func limitBatchBytes(then: (([String: Any]) -> SyncResponse)? = nil) {
    let srv = server!
    server.handler = { json in
      let data = (try? JSONSerialization.data(withJSONObject: json)) ?? Data()
      if data.count > 40 * 1024 {
        return .tooLarge
      }
      return then?(json) ?? srv.acceptAll(json)
    }
  }

  func test413ShrinksTelemetryChunkBatchAndCompletesUploadInSmallerBatches() async throws {
    try await insertOversizedTelemetryChunks(4)
    let coord = coordinator()
    limitBatchBytes()

    var retries = 0
    var sentBatches = 0
    for _ in 0..<30 {
      let pass = await coord.drainOnce()
      switch pass {
      case .retry:
        retries += 1
      case .sent(_, let morePending, _):
        sentBatches += 1
        if !morePending { break }
        continue
      default:
        break
      }
      XCTAssertFalse(coord.statusSnapshot().syncing)
      if case .sent(_, false, _) = pass { break }
    }

    XCTAssertGreaterThan(retries, 0)
    XCTAssertGreaterThanOrEqual(sentBatches, 2)
    XCTAssertEqual(try store.pendingCount(), 0)
  }

  func testSetWifiOnlyAndSetRidesSyncEnabledPersistLocallyUpdateSnapshotAndNotifyListeners() async throws {
    try await queue.write { db in
      try db.execute(
        sql: """
          INSERT INTO favorites (id, board_id, name, start_ms, end_ms, created_at, updated_at, sample_count, gps_point_count,
            distance_cm, moving_duration_ms, avg_speed_centi_kmh, max_speed_centi_kmh, battery_used_wh_milli)
          VALUES ('fav-1', 'board-1', 'Loop', 60000, 90000, 1000, 1000, 3, 1, 1200, 30000, 1500, 2500, 100)
          """
      )
    }
    setNetwork(onWifi: false)

    let coord = coordinator()
    var seen: [SyncStatusSnapshot] = []
    let unsub = coord.addListener { seen.append($0) }
    defer { unsub() }

    let initial = await coord.refreshStatus()
    XCTAssertFalse(initial.wifiOnly)
    XCTAssertFalse(initial.ridesSyncEnabled)
    XCTAssertEqual(initial.activity, .upToDate)

    let wifiSnap = try await coord.setWifiOnly(true)
    XCTAssertTrue(wifiSnap.wifiOnly)
    XCTAssertTrue(try store.readSyncWifiOnly())
    XCTAssertEqual(seen.last, wifiSnap)

    let ridesSnap = try await coord.setRidesSyncEnabled(true)
    XCTAssertTrue(ridesSnap.ridesSyncEnabled)
    XCTAssertEqual(ridesSnap.activity, .waitingForWifi)
    XCTAssertEqual(ridesSnap.pendingRows, 1)
    XCTAssertEqual(seen.last, ridesSnap)
    let gated = await coord.drainOnce()
    guard case .waiting = gated else { return XCTFail("Expected waiting for wifi") }
    XCTAssertTrue(server.receivedBatches.isEmpty)

    let cellularSnap = try await coord.setWifiOnly(false)
    XCTAssertFalse(cellularSnap.wifiOnly)
    XCTAssertFalse(try store.readSyncWifiOnly())
    XCTAssertEqual(cellularSnap.activity, .syncing)
    let sent = await coord.drainOnce()
    XCTAssertEqual(sent, .sent(rowCount: 1, morePending: false))
    XCTAssertEqual(server.receivedBatches.count, 1)
  }

  func testPopulatesSyncBindingOnUpgradedOrRestoredSignedInInstallAndResetsOnAccountSwitch() async throws {
    try enableRidesSync()
    try await queue.write { db in
      try db.execute(sql: "INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
      try db.execute(sql: "INSERT INTO sync_actions (target, board_id, entity_id, scope, start_ms, end_ms, deleted_at) VALUES ('favorite', NULL, 'fav-1', NULL, NULL, NULL, 1100)")
    }
    env = SyncEnvironment(
      ridingSamples: false,
      online: true,
      wifiOnly: false,
      onWifi: true,
      credentialReady: true,
      onlineBlocked: false,
      accountId: "acc-1",
      serverBaseUrl: "https://api.vescape.app/"
    )

    let coord = coordinator()
    XCTAssertNil(try store.readBinding())
    let first = await coord.drainOnce()
    XCTAssertEqual(first, .sent(rowCount: 2, morePending: false))
    let firstReplicaId = try assertBinding("acc-1")
    XCTAssertGreaterThan(try store.readCursor(.boards), 0)

    try await queue.write { db in
      try db.execute(sql: "DELETE FROM sync_binding")
    }
    await coord.onDatabaseReplaced()
    XCTAssertNotEqual(firstReplicaId, try assertBinding("acc-1"))

    env = SyncEnvironment(
      ridingSamples: false,
      online: true,
      wifiOnly: false,
      onWifi: true,
      credentialReady: true,
      onlineBlocked: false,
      accountId: "acc-2",
      serverBaseUrl: "https://api.vescape.app"
    )
    let batchesBeforeSwitch = server.receivedBatches.count
    let switched = await coord.drainOnce()
    if case .waiting = switched {} else {
      XCTFail("Expected waiting with zero pending rows after account switch, got \(switched)")
    }
    XCTAssertEqual(try store.readBinding()?.accountId, "acc-2")
    XCTAssertFalse(try store.readSyncRidesEnabled())
    XCTAssertEqual(server.receivedBatches.count, batchesBeforeSwitch)
  }

  func testBoardConfigSchemasSyncSeqAvoidsIdleFlashClearsPauseAndCapsRetryAfter() async throws {
    try await queue.write { db in
      try db.execute(sql: "INSERT INTO board_config_schemas (schema_hash, raw_xml, created_at) VALUES ('hash-1', '<a/>', 100)")
    }
    let coord = coordinator()
    let first = await coord.drainOnce()
    XCTAssertEqual(first, .sent(rowCount: 1, morePending: false))
    let firstCursor = try store.readCursor(.boardConfigSchemas)
    XCTAssertGreaterThan(firstCursor, 0)

    try await queue.write { db in
      try db.execute(sql: "DELETE FROM board_config_schemas WHERE schema_hash = 'hash-1'")
      try db.execute(sql: "INSERT INTO board_config_schemas (schema_hash, raw_xml, created_at) VALUES ('hash-2', '<b/>', 200)")
    }
    XCTAssertEqual(try store.pendingCount(), 1)
    let second = await coord.drainOnce()
    XCTAssertEqual(second, .sent(rowCount: 1, morePending: false))
    XCTAssertGreaterThan(try store.readCursor(.boardConfigSchemas), firstCursor)

    var idleSnapshots: [SyncStatusSnapshot] = []
    let unsub = coord.addListener { idleSnapshots.append($0) }
    let idlePass = await coord.drainOnce()
    unsub()
    guard case .waiting = idlePass else { return XCTFail("Expected waiting on idle") }
    XCTAssertFalse(idleSnapshots.contains { $0.syncing })

    try await queue.write { db in
      try db.execute(sql: "INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
    }
    server.handler = { _ in .unauthorized(finalAfterDeletion: false) }
    let paused = await coord.drainOnce()
    XCTAssertEqual(paused, .paused(.authentication))
    XCTAssertEqual(coord.statusSnapshot().pauseReason, .authentication)

    env = SyncEnvironment(
      ridingSamples: false,
      online: true,
      wifiOnly: false,
      onWifi: true,
      credentialReady: false,
      onlineBlocked: false
    )
    await coord.onCredentialCleared()
    XCTAssertEqual(coord.statusSnapshot().activity, .signedOut)
    XCTAssertNil(coord.statusSnapshot().pauseReason)

    XCTAssertEqual(
      SyncPolicy.retryAfterMs(["Retry-After": "999999999999999999"]),
      SyncPolicy.maxRetryAfterMs
    )
  }

  func testTeardownClearsSyncActionsAndCommitAdvancesPrunesUploadedRows() async throws {
    try await queue.write { db in
      try db.execute(sql: "INSERT INTO sync_actions (target, board_id, entity_id, scope, start_ms, end_ms, deleted_at) VALUES ('favorite', NULL, 'fav-1', NULL, NULL, NULL, 1000)")
      try db.execute(sql: "INSERT INTO sync_actions (target, board_id, entity_id, scope, start_ms, end_ms, deleted_at) VALUES ('accessoryGroundClearance', 'acc-1', 'clearance-1', NULL, NULL, NULL, 1100)")
    }

    let firstId = try await queue.read { db in
      try XCTUnwrap(try Int64.fetchOne(db, sql: "SELECT MIN(id) FROM sync_actions"))
    }
    XCTAssertTrue(try store.commitPush(fenceTicket: fence.ticket(), tiers: SyncTier.all, push: SyncPushCommit(advances: [.deleteActions: firstId])))
    let remainingAfterPrune = try await queue.read { db in
      try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM sync_actions") ?? -1
    }
    XCTAssertEqual(remainingAfterPrune, 1)

    let coord = coordinator()
    try await coord.teardownForAccountDeletion()
    let remainingAfterTeardown = try await queue.read { db in
      try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM sync_actions") ?? -1
    }
    XCTAssertEqual(remainingAfterTeardown, 0)
  }

  func testSetRidingSamplesSwitchesWakeCadenceBetweenRideAndIdleIntervals() async throws {
    let coord = coordinator()
    XCTAssertFalse(coord.isRidingSamples())
    let idlePass = await coord.drainOnce()
    XCTAssertEqual(idlePass, .waiting(atMs: nowMs + SyncPolicy.idleIntervalMs))

    coord.setRidingSamples(true)
    XCTAssertTrue(coord.isRidingSamples())
    let ridePass = await coord.drainOnce()
    XCTAssertEqual(ridePass, .waiting(atMs: nowMs + SyncPolicy.rideIntervalMs))

    coord.setRidingSamples(false)
    XCTAssertFalse(coord.isRidingSamples())
    let backToIdlePass = await coord.drainOnce()
    XCTAssertEqual(backToIdlePass, .waiting(atMs: nowMs + SyncPolicy.idleIntervalMs))
  }

  func testMultiBatchDrainKeepsSyncingTrueAcrossIntermediateBatchesAndClearsItWhenDrainCompletes() async throws {
    try await insertOversizedTelemetryChunks(4)
    let coord = coordinator()
    limitBatchBytes()
    let recorder = Recorder<Bool>()
    let unsub = coord.addListener { recorder.append($0.syncing) }
    defer { unsub() }

    let nextWakeAtMs = await coord.drainBurst()

    XCTAssertEqual(nextWakeAtMs, nowMs + SyncPolicy.idleIntervalMs)
    XCTAssertEqual(server.receivedBatches.filter { ($0["telemetryChunks"] as? [Any])?.count == 1 }.count, 4)
    XCTAssertEqual(try store.pendingCount(), 0)
    let burst = Array(recorder.values.drop(while: { !$0 }))
    XCTAssertGreaterThan(burst.count, 4)
    XCTAssertTrue(burst.dropLast().allSatisfy { $0 })
    XCTAssertEqual(burst.last, false)
    XCTAssertFalse(coord.statusSnapshot().syncing)
  }

  func testMultiBatchDrainClearsSyncingWhenItStopsWaitingOnBackoffOrPaused() async throws {
    try await insertOversizedTelemetryChunks(4)
    let coord = coordinator()
    let srv = server!
    var accepted = 0
    limitBatchBytes { json in
      accepted += 1
      return accepted == 2 ? .transient("http 503") : srv.acceptAll(json)
    }
    let recorder = Recorder<Bool>()
    let unsub = coord.addListener { recorder.append($0.syncing) }
    defer { unsub() }

    let backoffWakeAtMs = await coord.drainBurst()
    XCTAssertEqual(backoffWakeAtMs, nowMs + SyncPolicy.backoffStartMs)
    XCTAssertTrue(recorder.values.drop(while: { !$0 }).dropLast().allSatisfy { $0 })
    XCTAssertEqual(recorder.values.last, false)
    XCTAssertGreaterThan(try store.pendingCount(), 0)

    recorder.clear()
    await coord.triggerManualSync()
    limitBatchBytes { _ in .unauthorized(finalAfterDeletion: false) }
    let pausedWakeAtMs = await coord.drainBurst()
    XCTAssertEqual(pausedWakeAtMs, Int64.max)
    XCTAssertTrue(recorder.values.contains(true))
    XCTAssertEqual(recorder.values.last, false)
    XCTAssertEqual(coord.statusSnapshot().activity, .paused)
  }

  func testFailedUploadsReportServerUnreachableUntilTheServerAnswers() async throws {
    try await queue.write { db in
      try db.execute(sql: "INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
    }
    let (coord, _) = try boundCoordinator()
    coord.requestPull()
    for failure in [SyncResponse.transient("network"), .rateLimited(retryAfterMs: 45_000)] {
      server.handler = { _ in failure }
      _ = await coord.drainOnce()
      XCTAssertEqual(coord.statusSnapshot().activity, .serverUnreachable)
      XCTAssertEqual(coord.statusSnapshot().pendingRows, 1)
      XCTAssertFalse(coord.statusSnapshot().syncing)
      nowMs += 45_000
      let waiting = await coord.refreshStatus()
      XCTAssertEqual(waiting.activity, .serverUnreachable)
    }

    setNetwork(online: false)
    let offline = await coord.refreshStatus()
    XCTAssertEqual(offline.activity, .offline)
    setNetwork(online: true)

    await coord.triggerManualSync()
    let retrying = await coord.refreshStatus()
    XCTAssertEqual(retrying.activity, .syncing)

    server.handler = nil
    _ = await coord.drainBurst()
    XCTAssertEqual(coord.statusSnapshot().activity, .upToDate)
  }

  func testDrainThatMovesDataIsReportedOnceAndItsOwnDiagnosticUploadIsNot() async throws {
    let (coord, _) = try boundCoordinator()
    try enableRidesSync()
    try await insertAppSetting("units")
    server.queuePull(.core, pullPage(.core, nextSeq: 10, hasMore: false, settings: [("theme", "\"dark\"")]))

    coord.requestPull()
    _ = await coord.drainBurst()
    XCTAssertEqual(drains.count, 1)
    XCTAssertEqual(drains.first?.outcome, .completed)
    XCTAssertEqual(drains.first?.totals.uploadedRows, 1)
    XCTAssertEqual(drains.first?.totals.downloadedRows, 1)
    XCTAssertEqual(drainsEnded, 1)

    try await insertDiagnosticEvent()
    server.receivedBatches = []
    _ = await coord.drainBurst()
    XCTAssertEqual(server.receivedBatches.count, 1)
    XCTAssertEqual((server.receivedBatches.first?["diagnosticEvents"] as? [Any])?.count, 1)
    XCTAssertEqual(drains.count, 1)
    XCTAssertEqual(drainsEnded, 2)
  }

  func testWaitingDiagnosticEventsReadAsSyncedAndStillUploadWithTheNextDrain() async throws {
    let (coord, _) = try boundCoordinator()
    try enableRidesSync()
    try await insertDiagnosticEvent()

    let idle = await coord.refreshStatus()
    XCTAssertEqual(idle.activity, .upToDate)
    XCTAssertEqual(idle.pendingRows, 0)
    XCTAssertEqual(idle.pendingBytes, 0)
    XCTAssertEqual(try store.pendingCount(), 1)

    _ = await coord.drainBurst()
    XCTAssertEqual(server.receivedBatches.count, 1)
    XCTAssertEqual((server.receivedBatches.first?["diagnosticEvents"] as? [Any])?.count, 1)
    XCTAssertEqual(try store.pendingCount(), 0)
  }

  func testRowsWaitingForTheNextDrainArePendingNotSyncing() async throws {
    let (coord, _) = try boundCoordinator()
    try await insertAppSetting("units")
    let waiting = await coord.refreshStatus()
    XCTAssertEqual(waiting.activity, .pending)
    XCTAssertEqual(waiting.pendingRows, 1)
    _ = await coord.drainBurst()
    XCTAssertEqual(coord.statusSnapshot().activity, .upToDate)
  }

  func testOutageIsReportedOnceFollowedByItsRecovery() async throws {
    let (coord, _) = try boundCoordinator()
    try await insertAppSetting("units")
    server.handler = { _ in .transient("http 503") }

    _ = await coord.drainBurst()
    nowMs += SyncPolicy.backoffStartMs
    _ = await coord.drainBurst()
    XCTAssertEqual(drains.map(\.outcome), [.serverUnreachable])

    server.handler = nil
    nowMs += SyncPolicy.backoffMaxMs
    _ = await coord.drainBurst()
    XCTAssertEqual(drains.map(\.outcome), [.serverUnreachable, .completed])
  }

  func testRoutineUploadsWhileRidingAreNotReported() async throws {
    let (coord, _) = try boundCoordinator()
    coord.setRidingSamples(true)
    try await insertAppSetting("units")
    _ = await coord.drainBurst()
    XCTAssertEqual(server.receivedBatches.count, 1)
    XCTAssertTrue(drains.isEmpty)
    XCTAssertEqual(drainsEnded, 1)
  }

  private func insertAppSetting(_ key: String) async throws {
    try await queue.write { db in
      try db.execute(sql: "INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, '1', 1000)", arguments: [key])
    }
  }

  private func insertDiagnosticEvent() async throws {
    try await queue.write { db in
      try db.execute(
        sql: "INSERT INTO diagnostic_events (occurred_at_ms, elapsed_realtime_ms, event_name, properties_json) VALUES (1000, 1000, 'sync_finished', '{}')"
      )
    }
  }

  func testLocalDatabaseFailureBacksOffWithoutBlamingTheServer() async throws {
    let (coord, _) = try boundCoordinator()
    try await queue.write { db in
      try db.execute(sql: "CREATE TRIGGER reject_settings BEFORE INSERT ON app_settings BEGIN SELECT RAISE(ABORT, 'full'); END")
    }
    server.queuePull(.core, pullPage(.core, nextSeq: 5, hasMore: false, settings: [("units", "\"imperial\"")]))
    coord.requestPull()
    let wakeAtMs = await coord.drainBurst()
    XCTAssertEqual(wakeAtMs, nowMs + SyncPolicy.backoffStartMs)
    XCTAssertEqual(try store.readPullCursor(.core), 0)
    XCTAssertEqual(coord.statusSnapshot().activity, .syncing)
  }

  func testBurstPushesFirstThenDrainsMultipageCorePullWithReplicaHeaderAndStampsLastSyncedAt() async throws {
    try await queue.write { db in
      try db.execute(sql: "INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
    }
    let (coord, replicaId) = try boundCoordinator()
    server.queuePull(
      .core,
      pullPage(.core, nextSeq: 5, hasMore: true, settings: [("units", "\"imperial\"")]),
      pullPage(.core, nextSeq: 7, hasMore: false, settings: [("theme", "\"dark\""), ("syncWifiOnly", "true")])
    )
    coord.requestPull()
    let recorder = Recorder<Bool>()
    let downloaded = Recorder<Int>()
    let unsub = coord.addListener {
      recorder.append($0.syncing)
      downloaded.append($0.downloadedRows)
    }
    defer { unsub() }

    let wakeAtMs = await coord.drainBurst()

    XCTAssertEqual(wakeAtMs, nowMs + SyncPolicy.idleIntervalMs)
    XCTAssertEqual(server.calls, ["push", "pull:core", "pull:core"])
    XCTAssertEqual(server.sendReplicaIds, [replicaId])
    XCTAssertEqual(server.pullRequests.map(\.afterSeq), [0, 5])
    XCTAssertTrue(server.pullRequests.allSatisfy { $0.replicaId == replicaId && $0.limit == MAX_SYNC_BATCH_ROWS })
    XCTAssertEqual(try store.readPullCursor(.core), 7)
    XCTAssertEqual(try store.pendingCount(), 0)
    XCTAssertNil(try appSettingJson("syncWifiOnly"))
    XCTAssertEqual(Set(pulled.flatMap(\.mutatedSettingKeys)), ["units", "theme"])
    XCTAssertTrue(pulled.allSatisfy { $0.mutatedTables.contains(.appSettings) })

    let snapshot = coord.statusSnapshot()
    XCTAssertEqual(downloaded.values.max(), 2)
    XCTAssertEqual(snapshot.downloadedRows, 0)
    XCTAssertEqual(snapshot.lastSyncedAtMs, nowMs)
    XCTAssertEqual(try store.readLastSyncedAtMs(), nowMs)
    XCTAssertEqual(snapshot.activity, .upToDate)
    XCTAssertFalse(snapshot.syncing)
    let burst = Array(recorder.values.drop(while: { !$0 }))
    XCTAssertGreaterThan(burst.count, 2)
    XCTAssertTrue(burst.dropLast().allSatisfy { $0 })
    XCTAssertEqual(burst.last, false)
  }

  func testCredentialProvisionedWakesALoopParkedOnTheAuthPauseAndPullsWithoutAnotherTrigger() async throws {
    env = SyncEnvironment(ridingSamples: false, online: true, wifiOnly: false, onWifi: true, credentialReady: false, onlineBlocked: false)
    let srv = server!
    let environmentReads = Recorder<Bool>()
    let coord = SyncCoordinator(
      store: store,
      transportProvider: { srv },
      environmentProvider: { [unowned self] in
        environmentReads.append(true)
        return self.env
      },
      clock: { [unowned self] in self.nowMs },
      storageFailed: { false }
    )
    defer { coord.stop() }
    coord.start()
    try await waitUntil { !environmentReads.values.isEmpty }
    try await Task.sleep(nanoseconds: 200_000_000)
    XCTAssertTrue(srv.calls.isEmpty)

    env = SyncEnvironment(
      ridingSamples: false, online: true, wifiOnly: false, onWifi: true, credentialReady: true, onlineBlocked: false,
      accountId: "acc-1", serverBaseUrl: "https://api.vescape.app"
    )
    try await coord.onCredentialProvisioned(accountId: "acc-1", serverBaseUrl: "https://api.vescape.app")
    try await waitUntil { srv.calls.contains("pull:core") }
    XCTAssertEqual(srv.calls, ["pull:core"])
  }

  func testAPullRequestedWhileAPullIsInFlightIsNotLostWhenThatPullFinishes() async throws {
    let (coord, _) = try boundCoordinator()
    coord.requestPull()
    server.onPull = { [unowned self] in
      self.server.onPull = nil
      coord.requestPull()
    }
    _ = await coord.drainBurst()
    XCTAssertEqual(server.calls, ["pull:core"])
    let behind = await coord.refreshStatus()
    XCTAssertEqual(behind.activity, .syncing)
    _ = await coord.drainBurst()
    XCTAssertEqual(server.calls, ["pull:core", "pull:core"])
    XCTAssertEqual(coord.statusSnapshot().activity, .upToDate)
  }

  private func waitUntil(_ condition: () -> Bool, file: StaticString = #filePath, line: UInt = #line) async throws {
    let deadline = Date().addingTimeInterval(5)
    while !condition() {
      if Date() > deadline {
        XCTFail("condition not met in time", file: file, line: line)
        return
      }
      try await Task.sleep(nanoseconds: 10_000_000)
    }
  }

  func testRequestedPullShowsSyncingUntilCaughtUpAndIdleTimerPullsAgainWithNothingPending() async throws {
    let (coord, _) = try boundCoordinator()
    coord.requestPull()
    let requested = await coord.refreshStatus()
    XCTAssertEqual(requested.activity, .syncing)
    let firstWake = await coord.drainBurst()
    XCTAssertEqual(firstWake, nowMs + SyncPolicy.idleIntervalMs)
    XCTAssertEqual(server.calls, ["pull:core"])
    XCTAssertEqual(coord.statusSnapshot().activity, .upToDate)

    let secondWake = await coord.drainBurst()
    XCTAssertEqual(secondWake, nowMs + SyncPolicy.idleIntervalMs)
    XCTAssertEqual(server.calls, ["pull:core"])

    nowMs += SyncPolicy.idleIntervalMs
    _ = await coord.drainBurst()
    XCTAssertEqual(server.calls, ["pull:core", "pull:core"])

    await coord.triggerManualSync()
    _ = await coord.drainBurst()
    XCTAssertEqual(server.calls.filter { $0 == "pull:core" }.count, 3)
    XCTAssertEqual(coord.statusSnapshot().activity, .upToDate)
  }

  func testRidesPullIsSkippedWhileRidingAndGatedByWifiOnlyWhileCoreStillPullsOnCellular() async throws {
    try enableRidesSync()
    try store.writeSyncWifiOnly(true, nowMs: 1_000)
    setNetwork(onWifi: false)
    let (coord, _) = try boundCoordinator()
    coord.requestPull()
    _ = await coord.drainBurst()
    XCTAssertEqual(server.calls, ["pull:core"])

    setNetwork(onWifi: true)
    coord.requestPull()
    _ = await coord.drainBurst()
    XCTAssertEqual(server.calls, ["pull:core", "pull:core", "pull:rides"])

    coord.setRidingSamples(true)
    coord.requestPull()
    _ = await coord.drainBurst()
    XCTAssertEqual(server.calls, ["pull:core", "pull:core", "pull:rides", "pull:core"])
  }

  func testPullFailuresReusePushClassificationAndNeverAdvanceTheCursor() async throws {
    let (coord, _) = try boundCoordinator()
    server.pullPages[.core] = [.transient("http 503")]
    coord.requestPull()
    let backoffWake = await coord.drainBurst()
    XCTAssertEqual(backoffWake, nowMs + SyncPolicy.backoffStartMs)
    XCTAssertEqual(try store.readPullCursor(.core), 0)
    XCTAssertEqual(coord.statusSnapshot().activity, .serverUnreachable)

    nowMs += SyncPolicy.backoffStartMs
    server.queuePull(.core, pullPage(.core, nextSeq: 4, hasMore: true), pullPage(.core, nextSeq: 4, hasMore: true))
    _ = await coord.drainBurst()
    XCTAssertEqual(server.pullRequests.map(\.afterSeq), [0, 0, 4])
    XCTAssertEqual(try store.readPullCursor(.core), 4)
    XCTAssertEqual(coord.statusSnapshot().activity, .paused)
    XCTAssertEqual(recordedFailures.last?.0, .protocol)
    XCTAssertEqual(recordedFailures.last?.1, "pull:cursorMismatch")

    await coord.triggerManualSync()
    server.pullPages[.core] = [.unauthorized(finalAfterDeletion: false)]
    _ = await coord.drainBurst()
    XCTAssertEqual(coord.statusSnapshot().pauseReason, .authentication)
    XCTAssertEqual(recordedFailures.last?.1, "pull:401")
    XCTAssertEqual(try store.readPullCursor(.core), 4)
  }

  func testDatabaseReplacementDuringPullDropsThePageWithoutAdvancingTheCursor() async throws {
    let (coord, _) = try boundCoordinator()
    server.queuePull(.core, pullPage(.core, nextSeq: 9, hasMore: false, settings: [("units", "\"imperial\"")]))
    let fence = self.fence!
    server.onPull = { fence.fence {} }
    coord.requestPull()
    _ = await coord.drainBurst()
    XCTAssertEqual(try store.readPullCursor(.core), 0)
    XCTAssertNil(try appSettingJson("units"))
    XCTAssertTrue(pulled.isEmpty)
    XCTAssertNil(coord.statusSnapshot().lastSyncedAtMs)
  }

  func testDownloadedRowsResetsAfterEachBurstAndAccountResetClearsLastSyncedAt() async throws {
    let (coord, _) = try boundCoordinator()
    server.queuePull(.core, pullPage(.core, nextSeq: 2, hasMore: false, settings: [("units", "\"imperial\"")]))
    let downloaded = Recorder<Int>()
    let unsub = coord.addListener { downloaded.append($0.downloadedRows) }
    coord.requestPull()
    _ = await coord.drainBurst()
    XCTAssertEqual(downloaded.values.max(), 1)
    XCTAssertEqual(coord.statusSnapshot().downloadedRows, 0)
    downloaded.clear()
    coord.requestPull()
    _ = await coord.drainBurst()
    unsub()
    XCTAssertEqual(downloaded.values.max(), 0)
    XCTAssertEqual(try store.readLastSyncedAtMs(), nowMs)

    setAccount("acc-2")
    _ = await coord.drainOnce()
    let snapshot = coord.statusSnapshot()
    XCTAssertEqual(snapshot.downloadedRows, 0)
    XCTAssertNil(snapshot.lastSyncedAtMs)
    XCTAssertNil(try store.readLastSyncedAtMs())
    XCTAssertEqual(try store.readPullCursor(.core), 0)
  }

  func testPullFanOutMapsMutatedTablesToAppDataChangedScopesAndHistoryRefreshes() {
    let tables: Set<SyncTable> = [
      .appSettings, .boardSettings, .accessoryBrakeLight, .vescFaultCaptures, .boardConfigSchemas, .places, .telemetryMarkers,
    ]
    XCTAssertEqual(
      SyncPullFanOut.scopes(tables),
      [.settings, .boards, .accessories, .vescFaults, .boardConfigRevisions, .places]
    )
    XCTAssertTrue(SyncPullFanOut.historyChanged(tables))
    XCTAssertFalse(SyncPullFanOut.historyChanged([.boards, .diagnosticEvents]))
  }

  func testWifiOnlySkippedRidesPullReportsWaitingForWifiWithoutStampingLastSyncedAt() async throws {
    try enableRidesSync()
    try store.writeSyncWifiOnly(true, nowMs: 1000)
    env = SyncEnvironment(
      ridingSamples: false,
      online: true,
      wifiOnly: true,
      onWifi: false,
      credentialReady: true,
      onlineBlocked: false,
      ridesSyncEnabled: true,
      accountId: "acc-1",
      serverBaseUrl: "https://api.vescape.app"
    )
    let (coord, _) = try boundCoordinator()
    server.queuePull(.core, pullPage(.core, nextSeq: 3, hasMore: false, settings: [("units", "\"imperial\"")]))
    coord.requestPull()
    _ = await coord.drainBurst()

    XCTAssertEqual(server.pullRequests.map(\.tier), [.core])
    XCTAssertEqual(coord.statusSnapshot().activity, .waitingForWifi)
    XCTAssertNil(coord.statusSnapshot().lastSyncedAtMs)
    XCTAssertNil(try store.readLastSyncedAtMs())
  }

  func testPullExceedingMaxDrainStepsKeepsSyncingAndDownloadedRowsAcrossYield() async throws {
    let (coord, _) = try boundCoordinator()
    for i in 1...52 {
      server.queuePull(.core, pullPage(.core, nextSeq: Int64(i), hasMore: i < 52, settings: [("k\(i)", "\"v\(i)\"")]))
    }
    coord.requestPull()

    let firstWake = await coord.drainBurst()
    XCTAssertEqual(firstWake, nowMs)
    let midSnapshot = coord.statusSnapshot()
    XCTAssertTrue(midSnapshot.syncing)
    XCTAssertEqual(midSnapshot.downloadedRows, 50)

    let secondWake = await coord.drainBurst()
    XCTAssertEqual(secondWake, nowMs + SyncPolicy.idleIntervalMs)
    let endSnapshot = coord.statusSnapshot()
    XCTAssertFalse(endSnapshot.syncing)
    XCTAssertEqual(endSnapshot.downloadedRows, 0)
    XCTAssertEqual(try store.readPullCursor(.core), 52)
  }

  func testTransientPullFailureHalvesPullLimitOnRetryAndRestoresAfterSuccess() async throws {
    let (coord, _) = try boundCoordinator()
    server.pullPages[.core] = [.transient("network")]
    coord.requestPull()
    _ = await coord.drainBurst()

    nowMs += SyncPolicy.backoffStartMs
    server.queuePull(.core, pullPage(.core, nextSeq: 5, hasMore: false))
    _ = await coord.drainBurst()

    nowMs += SyncPolicy.idleIntervalMs
    server.queuePull(.core, pullPage(.core, nextSeq: 6, hasMore: false))
    coord.requestPull()
    _ = await coord.drainBurst()

    XCTAssertEqual(server.pullRequests.map(\.limit), [MAX_SYNC_BATCH_ROWS, MAX_SYNC_BATCH_ROWS / 2, MAX_SYNC_BATCH_ROWS])
  }

  func testEarlyKickDuringFiniteSleepDoesNotHotLoop() async throws {
    let (coord, _) = try boundCoordinator()
    let pulls = Recorder<Int64>()
    server.onPull = { pulls.append(self.nowMs) }

    coord.start()
    try await Task.sleep(nanoseconds: 120_000_000)
    let countBeforeKick = pulls.values.count
    coord.requestPull()
    try await Task.sleep(nanoseconds: 150_000_000)
    let countAfterKick = pulls.values.count
    try await Task.sleep(nanoseconds: 150_000_000)
    let countAfterSettling = pulls.values.count
    coord.stop()

    XCTAssertGreaterThanOrEqual(countAfterKick, countBeforeKick + 1)
    XCTAssertEqual(countAfterSettling, countAfterKick)
  }

  func testSameAccountMovingToNewOriginReArmsAndReUploadsLocalData() async throws {
    let (coord, _) = try boundCoordinator()
    try await queue.write { db in
      try db.execute(sql: "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('units', '\"metric\"', 2000)")
    }
    let first = await coord.drainOnce()
    XCTAssertEqual(first, .sent(rowCount: 1, morePending: false))
    XCTAssertEqual(try store.pendingCount(), 0)

    env = SyncEnvironment(
      ridingSamples: false,
      online: true,
      wifiOnly: false,
      onWifi: true,
      credentialReady: true,
      onlineBlocked: false,
      ridesSyncEnabled: false,
      accountId: "acc-1",
      serverBaseUrl: "https://next.vescape.app"
    )
    let second = await coord.drainOnce()
    XCTAssertEqual(second, .sent(rowCount: 1, morePending: false))
    XCTAssertEqual(server.receivedBatches.count, 2)
  }

  @discardableResult
  private func assertBinding(_ accountId: String, file: StaticString = #filePath, line: UInt = #line) throws -> String {
    let binding = try XCTUnwrap(try store.readBinding(), file: file, line: line)
    XCTAssertEqual(
      binding,
      SyncBinding(accountId: accountId, serverBaseUrl: "https://api.vescape.app", boundAt: nowMs, replicaId: binding.replicaId),
      file: file,
      line: line
    )
    XCTAssertNotNil(
      binding.replicaId.range(of: "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", options: .regularExpression),
      file: file,
      line: line
    )
    return binding.replicaId
  }

  func testAcceptedResponseIgnoresUnknownTableKeys() async throws {
    let (coord, _) = try await boundCoordinator()
    try await queue.write { db in
      try db.execute(sql: "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('units', '\"metric\"', 2000)")
    }
    server.handler = { _ in
      .accepted(#"{"accepted":{"appSettings":1,"futureWidgets":0,"legacyZones":3}}"#)
    }
    let pass = await coord.drainOnce()
    XCTAssertEqual(pass, .sent(rowCount: 1, morePending: false))
    XCTAssertEqual(try store.pendingCount(), 0)
  }

  private let chunkBoardId = "6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f"

  private func telemetryPayload(_ offsets: [Int64]) throws -> Data {
    try TelemetryChunkCodec.encode(offsets.map {
      TelemetrySample(
        capturedAtMs: 60_000 + $0, elapsedRealtimeMs: 0, canId: 9, flags: Int32(TELEMETRY_FLAG_KEYFRAME),
        values: [Int64?](repeating: 3, count: TELEMETRY_CHUNK_VALUE_COLUMNS))
    })
  }

  private func writeLocalChunk(_ offsets: [Int64]) async throws {
    let payload = try telemetryPayload(offsets)
    let boardId = chunkBoardId
    try await queue.write { db in
      try db.execute(sql: "INSERT OR IGNORE INTO boards (id, name, created_at) VALUES (?, 'GT', 500)", arguments: [boardId])
      try db.execute(
        sql: """
          INSERT INTO telemetry_chunks (board_key, minute_start_ms, codec_version, sample_count, first_at_ms, last_at_ms, payload)
          SELECT key, 60000, 1, ?, ?, ?, ? FROM boards WHERE id = ?
          """,
        arguments: [offsets.count, 60_000 + offsets.first!, 60_000 + offsets.last!, payload, boardId]
      )
    }
  }

  private func localChunkOffsets() async throws -> [Int64] {
    let payload = try await queue.read { try Data.fetchOne($0, sql: "SELECT payload FROM telemetry_chunks") }
    return try TelemetryChunkCodec.decode(try XCTUnwrap(payload)).map { $0.capturedAtMs - 60_000 }
  }

  private func chunkBasePage(_ tier: SyncTier, _ nextSeq: Int64, updatedAt: Int64? = nil, _ offsets: [Int64] = []) throws -> String {
    var rows: [String: Any] = [:]
    if let updatedAt {
      rows["telemetryChunks"] = [
        [
          "boardId": chunkBoardId, "minuteStartMs": 60_000, "codecVersion": 1, "sampleCount": offsets.count,
          "firstAtMs": 60_000 + offsets.first!, "lastAtMs": 60_000 + offsets.last!,
          "payload": try telemetryPayload(offsets).base64EncodedString(), "updatedAt": updatedAt,
        ] as [String: Any]
      ]
    }
    let page: [String: Any] = ["tier": tier.wire, "nextSeq": nextSeq, "hasMore": false, "rows": rows, "chunkBase": true]
    return String(decoding: try JSONSerialization.data(withJSONObject: page), as: UTF8.self)
  }

  private func conflicted(_ batch: [String: Any]) -> SyncResponse {
    let reply: [String: Any] = [
      "accepted": batch.mapValues { ($0 as? [Any])?.count ?? 0 },
      "chunkBase": true,
      "chunkConflicts": ["telemetryChunks": [["boardId": chunkBoardId, "minuteStartMs": 60_000] as [String: Any]]],
    ]
    return .accepted(String(decoding: try! JSONSerialization.data(withJSONObject: reply), as: UTF8.self))
  }

  private func chunkPushes() -> Int { server.receivedBatches.filter { $0["telemetryChunks"] != nil }.count }

  private func chunkBaseCoordinator() async throws -> SyncCoordinator {
    let (coord, _) = try boundCoordinator()
    try enableRidesSync()
    server.queuePull(.core, try chunkBasePage(.core, 1))
    server.queuePull(.rides, try chunkBasePage(.rides, 1))
    _ = await coord.drainBurst()
    server.calls.removeAll()
    pulled.removeAll()
    try await writeLocalChunk([1_000])
    return coord
  }

  func testChunkConflictPullsMergesAndUploadsInTheSameDrain() async throws {
    let coord = try await chunkBaseCoordinator()
    let mergePage = try chunkBasePage(.rides, 2, updatedAt: 77, [2_000])
    var conflicts = 0
    server.handler = { [unowned self] batch in
      if conflicts > 0 { return self.server.acceptAll(batch) }
      conflicts += 1
      self.server.queuePull(.rides, mergePage)
      return self.conflicted(batch)
    }
    _ = await coord.drainBurst()

    XCTAssertEqual(Array(server.calls.prefix(4)), ["push", "pull:core", "pull:rides", "push"])
    XCTAssertEqual(chunkPushes(), 2)
    let resent = try XCTUnwrap((server.receivedBatches.last?["telemetryChunks"] as? [[String: Any]])?.first)
    XCTAssertEqual((resent["baseUpdatedAt"] as? NSNumber)?.int64Value, 77)
    let offsets = try await localChunkOffsets()
    XCTAssertEqual(offsets, [1_000, 2_000])
    XCTAssertTrue(pulled.contains { $0.mutatedTables.contains(.telemetryChunks) }, "the merged minute reaches the onPulled listeners")
    XCTAssertEqual(try store.pendingCount(), 0)
    XCTAssertEqual(coord.statusSnapshot().activity, .upToDate)
  }

  func testChunksWaitForAnUnknownServerAndUploadInTheDrainThatLearnsIt() async throws {
    for (riding, supported) in [(false, true), (false, false), (true, true), (true, false)] {
      try setUpWithError()
      let coord = try await chunkBaseCoordinator()
      coord.setRidingSamples(riding)
      _ = await coord.drainBurst()
      try await queue.write {
        try $0.execute(sql: SyncSchema.forgetChunkBaseSql)
        try $0.execute(sql: "UPDATE telemetry_chunks SET payload = payload")
      }
      server.calls.removeAll()
      server.receivedBatches.removeAll()

      for _ in 0..<5 {
        let wakeAtMs = await coord.drainBurst()
        XCTAssertTrue((nowMs + 1...nowMs + SyncPolicy.idleIntervalMs).contains(wakeAtMs), "a held chunk waits for a later wake, not a loop")
      }
      XCTAssertEqual(server.calls, [])
      XCTAssertEqual(try store.pendingCount(), 1)

      nowMs += SyncPolicy.idleIntervalMs
      if supported {
        server.queuePull(.core, try chunkBasePage(.core, 2))
        server.queuePull(.rides, try chunkBasePage(.rides, 2))
      }
      _ = await coord.drainBurst()
      let expected = (riding ? ["pull:core"] : ["pull:core", "pull:rides"]) + ["push"]
      XCTAssertEqual(Array(server.calls.prefix(expected.count)), expected, "riding \(riding), supported \(supported)")
      XCTAssertEqual(server.receivedBatches.count, 1)
      let sent = try XCTUnwrap((server.receivedBatches.last?["telemetryChunks"] as? [[String: Any]])?.first)
      XCTAssertEqual(sent["baseUpdatedAt"] != nil, supported)
      XCTAssertEqual(try store.pendingCount(), 0)
      XCTAssertTrue(recordedFailures.isEmpty)
    }
  }

  func testConflictTakesNoFollowUpSlotWhenAPullIsAlreadyDue() async throws {
    let coord = try await chunkBaseCoordinator()
    var version: Int64 = 100
    server.handler = { [unowned self] batch in
      version += 1
      self.server.pullPages[.rides] = []
      self.server.queuePull(.rides, try! self.chunkBasePage(.rides, version, updatedAt: version, [1_000, 2_000]))
      return self.conflicted(batch)
    }
    for round in 0...SyncFollowUpBudget.maxPerWindow {
      if round > 0 { try await queue.write { try $0.execute(sql: "UPDATE telemetry_chunks SET payload = payload") } }
      if round < SyncFollowUpBudget.maxPerWindow { coord.requestPull() }
      server.calls.removeAll()
      _ = await coord.drainBurst()
      XCTAssertEqual(server.calls, ["push", "pull:core", "pull:rides"], "round \(round)")
    }
  }

  func testServerThatConflictsForeverCannotMakeTheDrainSpin() async throws {
    let coord = try await chunkBaseCoordinator()
    var version: Int64 = 100
    server.handler = { [unowned self] batch in
      version += 1
      self.server.pullPages[.rides] = []
      self.server.queuePull(.rides, try! self.chunkBasePage(.rides, version, updatedAt: version, [version]))
      return self.conflicted(batch)
    }
    _ = await coord.drainBurst()
    let afterOneDrain = chunkPushes()
    XCTAssertTrue((2...SyncFollowUpBudget.maxPerWindow + 1).contains(afterOneDrain), "\(afterOneDrain) pushes")

    for _ in 0..<30 { _ = await coord.drainBurst() }
    XCTAssertLessThanOrEqual(chunkPushes(), afterOneDrain + 1)
    XCTAssertTrue(recordedFailures.isEmpty)

    nowMs += SyncPolicy.idleIntervalMs
    let before = chunkPushes()
    _ = await coord.drainBurst()
    XCTAssertGreaterThan(chunkPushes(), before, "the next idle interval tries again")
    XCTAssertLessThanOrEqual(chunkPushes(), before + SyncFollowUpBudget.maxPerWindow + 1)
  }

  func testEndOfARecordingPullsRides() async throws {
    let coord = try await chunkBaseCoordinator()
    coord.setRidingSamples(true)
    coord.requestPull()
    _ = await coord.drainBurst()
    XCTAssertFalse(server.calls.contains("pull:rides"), "rides are not pulled while riding")
    server.calls.removeAll()
    coord.setRidingSamples(false)
    _ = await coord.drainBurst()
    XCTAssertTrue(server.calls.contains("pull:rides"))
  }
}

private final class Recorder<Value>: @unchecked Sendable {
  private let lock = NSLock()
  private var recorded: [Value] = []

  var values: [Value] {
    lock.lock()
    defer { lock.unlock() }
    return recorded
  }

  func append(_ value: Value) {
    lock.lock()
    recorded.append(value)
    lock.unlock()
  }

  func clear() {
    lock.lock()
    recorded.removeAll()
    lock.unlock()
  }
}

private func pullPage(_ tier: SyncTier, nextSeq: Int64, hasMore: Bool, settings: [(String, String)] = []) -> String {
  var rows: [String: Any] = [:]
  if !settings.isEmpty {
    rows["appSettings"] = settings.map { ["key": $0.0, "valueJson": $0.1, "updatedAt": 5_000] as [String: Any] }
  }
  let page: [String: Any] = ["tier": tier.wire, "nextSeq": nextSeq, "hasMore": hasMore, "rows": rows]
  let data = try! JSONSerialization.data(withJSONObject: page)
  return String(data: data, encoding: .utf8)!
}
