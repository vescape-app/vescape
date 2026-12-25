import Foundation
import GRDB
import VescapeCore

/// @parity /modules/vescape-core/persistence-jvm/src/test/kotlin/expo/modules/vescapecore/sync/SyncPullApplierHostTest.kt `SyncPullApplierHostTest`
func runSyncPullApplierContract() throws {
  let fixture = try JSONSerialization.jsonObject(
    with: Data(contentsOf: root.appendingPathComponent("shared/sync-pull-contract.json"))
  ) as! [String: Any]
  let boardId = "6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f"
  let nowMs: Int64 = 50_000

  final class Harness {
    let queue: DatabaseQueue
    let fence = DatabaseReplacementFence()
    let store: SyncStore
    let applier: SyncPullApplier
    let binding: SyncBinding

    init() throws {
      let queue = try DatabaseQueue()
      try VescapeDatabase.migrator.migrate(queue)
      self.queue = queue
      store = SyncStore(databaseProvider: { queue }, fence: fence)
      applier = SyncPullApplier(databaseProvider: { queue }, fence: fence)
      binding = try store.bindAccount(accountId: "acct-1", serverBaseUrl: "https://sync.example", nowMs: 1).binding
    }

    @discardableResult
    func apply(_ page: SyncPullPage, _ nowMs: Int64, binding: SyncBinding? = nil) throws -> SyncPullResult {
      try applier.apply(page, fenceTicket: fence.ticket(), binding: binding ?? self.binding, nowMs: nowMs)
    }

    func sql(_ statement: String) throws { try queue.write { try $0.execute(sql: statement) } }
    func long(_ sql: String) throws -> Int64? { try queue.read { try Int64.fetchOne($0, sql: sql) } }
    func text(_ sql: String) throws -> String? { try queue.read { try String.fetchOne($0, sql: sql) } }
    func blob(_ sql: String) throws -> Data? { try queue.read { try Data.fetchOne($0, sql: sql) } }
    func count(_ table: String) throws -> Int64 { try long("SELECT COUNT(*) FROM \(table)") ?? -1 }
    func totalRows() throws -> Int64 {
      try SYNC_PULL_SPECS.reduce(0) { $0 + (try count($1.sqlTable)) } + count("sync_pull_cursors") + count("sync_actions")
    }
  }

  func section(_ name: String) -> [String: Any] { fixture[name] as! [String: Any] }

  func page(_ json: [String: Any]) throws -> SyncPullPage {
    let body = String(data: try JSONSerialization.data(withJSONObject: json), encoding: .utf8)!
    guard let page = SyncPullPage.parse(body) else { throw Failure(description: "page decodes") }
    return page
  }

  func page(_ tier: String, _ nextSeq: Int64, _ rows: [String: [[String: Any]]]) throws -> SyncPullPage {
    try page(["tier": tier, "nextSeq": nextSeq, "hasMore": false, "rows": rows])
  }

  func row(_ sectionName: String, _ table: String, _ index: Int = 0, _ overrides: [String: Any] = [:]) -> [String: Any] {
    let rows = section(sectionName)["rows"] as! [String: Any]
    let base = (rows[table] as! [[String: Any]])[index]
    return base.merging(overrides) { _, new in new }
  }

  do {
    let h = try Harness()
    let core = try h.apply(try page(section("core")), nowMs)
    let rides = try h.apply(try page(section("rides")), nowMs)
    let places = try h.apply(try page(section("places")), nowMs)
    try require(core.applied && rides.applied && places.applied, "full pages apply")
    try require(places.mutatedTables == [.places], "places page mutates places only")
    try require(core.appliedRows > 0 && rides.appliedRows > 0, "full pages write rows")
    try require(core.mutatedTables.contains(.boards), "core mutates boards")
    try require(rides.mutatedTables.isSuperset(of: [.telemetryChunks, .telemetryMinuteBuckets]), "rides mutates telemetry")
    try require(try h.long("SELECT after_seq FROM sync_pull_cursors WHERE tier = 'core'") == 22, "core cursor advances")
    try require(try h.long("SELECT after_seq FROM sync_pull_cursors WHERE tier = 'rides'") == 37, "rides cursor advances")
    try require(try h.long("SELECT after_seq FROM sync_pull_cursors WHERE tier = 'places'") == 41, "places cursor advances")
    try require(try h.store.pendingCount() == 0, "pulled rows are not pending")
    try require(try h.count("sync_actions") == 0, "pull writes no sync actions")
    try require(try h.long("SELECT value FROM sync_sequences WHERE name = 'pull_active'") == 0, "pull_active resets")
    try require(try h.text("SELECT name FROM boards WHERE id = '\(boardId)'") == "Onewheel", "board name")
    try require(try h.long("SELECT deleted_at FROM boards WHERE id = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d'") == 1200, "tombstoned board")
    try require(try h.long("SELECT enabled FROM alerts WHERE id = 'alert-1'") == 1, "bool column")
    try require(try h.blob("SELECT raw_config FROM board_config_revisions") == Data([1, 2, 3, 4]), "base64 blob")
    try require(try h.long("SELECT package_signature FROM board_config_revisions") == -1_234_567_890_123, "negative int64")
    try require(try h.long("SELECT occurred_at FROM vesc_fault_occurrences WHERE id = 'fault-1'") == 900, "renamed column")
    try require(try h.count("telemetry_markers") == 2, "markers")
    try require(try h.count("vesc_fault_capture_samples") == 1, "capture samples")
    for spec in SYNC_PULL_SPECS where spec.write == .upsert {
      try require(try h.long("SELECT COALESCE(MAX(sync_seq), 0) FROM \(spec.sqlTable)") == 0, "\(spec.sqlTable) keeps sync_seq 0")
    }
    try require(try h.long("SELECT updated_at FROM tune_profiles WHERE id = 'tune-1'") == 1000, "exact updated_at")
    try require(try h.long("SELECT updated_at FROM telemetry_chunks") == 90000, "exact chunk updated_at")
    try require(try h.text("SELECT icon FROM places WHERE id = 'zone-1'") == "home", "places pull writes icon")
    try require(try h.text("SELECT icon FROM places WHERE id = 'place-cafe'") == "coffee", "custom place icon")
    try require(try h.long("SELECT privacy_radius_meters FROM places WHERE id = 'zone-1'") == 250, "place radius")
  }

  do {
    let h = try Harness()
    try h.apply(try page(section("places")), nowMs)
    let legacy = try h.apply(
      try page("rides", 38, [
        "privacyZones": [row("rides", "privacyZones", 0, ["name": "Legacy Name", "updatedAt": 5000])],
        "deleteActions": [["target": "privacyZone", "id": "place-cafe", "deletedAt": 5000]],
      ]),
      nowMs
    )
    try require(legacy.applied && legacy.appliedRows == 0, "legacy privacy zones in rides pages are ignored")
    try require(try h.text("SELECT name FROM places WHERE id = 'zone-1'") == "Home", "legacy row does not overwrite Place")
    try require(try h.text("SELECT id FROM places WHERE id = 'place-cafe'") != nil, "legacy delete does not remove Place")
    try require(try h.long("SELECT after_seq FROM sync_pull_cursors WHERE tier = 'rides'") == 38, "rides cursor still advances")
  }

  do {
    let h = try Harness()
    let insertLocalHome: (String, Int) throws -> Void = { id, updatedAt in
      try h.sql(
        "INSERT INTO places (id, preset, name, icon, center_latitude_e7, center_longitude_e7, privacy_zone_enabled, privacy_radius_meters, created_at, updated_at) " +
          "VALUES ('\(id)', 'home', 'Local Home', 'home', 100, 200, 1, 150, 500, \(updatedAt))"
      )
    }
    try insertLocalHome("home-local", 500)
    try h.apply(try page("places", 1, ["places": [row("places", "places", 0)]]), nowMs)
    try require(try h.text("SELECT preset FROM places WHERE id = 'home-local'") == "custom", "older local home is demoted")
    try require(try h.long("SELECT privacy_zone_enabled FROM places WHERE id = 'home-local'") == 1, "demoted home keeps its privacy zone")
    try require(try h.text("SELECT id FROM places WHERE preset = 'home'") == "zone-1", "pulled home takes the preset")

    try h.sql("DELETE FROM places")
    try insertLocalHome("home-local", 5000)
    let stale = try h.apply(try page("places", 2, ["places": [row("places", "places", 0)]]), nowMs)
    try require(stale.applied, "stale home page applies")
    try require(try h.text("SELECT id FROM places WHERE preset = 'home'") == "home-local", "newer local home stays")
    try require(try h.text("SELECT preset FROM places WHERE id = 'zone-1'") == "custom", "stale pulled home is stored as custom")
    try require(try h.long("SELECT after_seq FROM sync_pull_cursors WHERE tier = 'places'") == 2, "places cursor advances")

    try h.sql("DELETE FROM places")
    try insertLocalHome("zzz-local", 1000)
    try h.apply(try page("places", 3, ["places": [row("places", "places", 0)]]), nowMs)
    try require(try h.text("SELECT id FROM places WHERE preset = 'home'") == "zzz-local", "updated_at tie goes to the higher id")
    try require(try h.text("SELECT preset FROM places WHERE id = 'zone-1'") == "custom", "tie loser is demoted")
    try require(try h.count("sync_actions") == 0, "preset replacement records no sync action")
  }

  do {
    let h = try Harness()
    try h.sql(
      "INSERT INTO places (id, preset, name, icon, center_latitude_e7, center_longitude_e7, privacy_zone_enabled, privacy_radius_meters, created_at, updated_at) " +
        "VALUES ('zone-1', 'custom', 'Renamed', 'pin', 100, 200, 1, 150, 500, 9000), " +
        "('home-local', 'home', 'Local Home', 'home', 100, 200, 1, 150, 500, 500)"
    )
    try h.apply(try page("places", 1, ["places": [row("places", "places", 0)]]), nowMs)
    try require(try h.text("SELECT id FROM places WHERE preset = 'home'") == "home-local", "older pull of a newer local row leaves the home holder")
    try require(try h.text("SELECT name FROM places WHERE id = 'zone-1'") == "Renamed", "newer local row is kept")
  }

  do {
    let h = try Harness()
    try h.apply(try page(section("core")), nowMs)
    try h.apply(try page(section("rides")), nowMs)
    try h.sql("INSERT OR REPLACE INTO app_settings (key, value_json, updated_at) VALUES ('units', '\"imperial\"', 2000)")
    try h.sql("INSERT OR REPLACE INTO app_settings (key, value_json, updated_at) VALUES ('syncRidesEnabled', 'true', 2000)")
    try h.sql("INSERT OR REPLACE INTO app_settings (key, value_json, updated_at) VALUES ('syncPlacesEnabled', 'true', 2000)")
    try h.sql("INSERT OR REPLACE INTO app_settings (key, value_json, updated_at) VALUES ('syncRidesBannerDismissed', 'true', 2000)")
    try h.sql(
      "INSERT INTO places (id, preset, name, icon, center_latitude_e7, center_longitude_e7, privacy_zone_enabled, privacy_radius_meters, created_at, updated_at) " +
        "VALUES ('zone-a', 'custom', 'Custom A', 'coffee', 100, 200, 1, 150, 2000, 2000)"
    )
    let boardKey = try h.long("SELECT key FROM boards WHERE id = '\(boardId)'")!
    try h.sql(
      "INSERT INTO ride_track_points (board_key, fix_at_ms, latitude_e7, longitude_e7, accuracy_cm, gps_speed_centi_mps, bearing_centi_deg, altitude_cm) " +
        "VALUES (\(boardKey), 750000, 100, 200, 500, 0, 0, 0)"
    )
    try require(try h.store.pendingCount() >= 3, "account A writes are pending")

    try require(try h.store.bindAccount(accountId: "acct-2", serverBaseUrl: "https://sync.example", nowMs: 2).resetOccurred, "rebind resets")
    try require(try h.store.pendingCount() == 0, "account switch suppresses prior account rows")
    try require(try !h.store.readSyncRidesEnabled(), "account switch clears rides consent")
    try require(try !h.store.readSyncPlacesEnabled(), "account switch clears places consent")
    try require(try h.text("SELECT value_json FROM app_settings WHERE key = 'syncRidesEnabled'") == nil, "rides flag removed")
    try require(try h.text("SELECT value_json FROM app_settings WHERE key = 'syncRidesBannerDismissed'") == nil, "banner flag removed")
    try require(try h.text("SELECT id FROM places WHERE id = 'zone-a'") != nil, "offline local data stays on phone")

    try h.sql("INSERT OR REPLACE INTO app_settings (key, value_json, updated_at) VALUES ('units', '\"metric\"', 3000)")
    try require(try h.store.pendingCount() == 1, "post-switch writes upload to new account")
  }

  do {
    let h = try Harness()
    try h.apply(try page(section("core")), nowMs)
    try h.apply(try page(section("rides")), nowMs)
    try require(try h.store.pendingCount() == 0, "pulled rows start clean")
    let tuneUpdatedAt = try h.long("SELECT updated_at FROM tune_profiles WHERE id = 'tune-1'")
    let chunkUpdatedAt = try h.long("SELECT updated_at FROM telemetry_chunks")
    let boardUpdatedAt = try h.long("SELECT updated_at FROM boards WHERE id = '\(boardId)'")
    for statement in SyncSchema.restoreResetSql { try h.sql(statement) }
    try require(try !h.store.bindAccount(accountId: h.binding.accountId, serverBaseUrl: h.binding.serverBaseUrl, nowMs: 2).resetOccurred, "same-account restore binds fresh")
    let seqTables = SyncSchema.mutableTables + SyncSchema.insertOnlySeqTables
    for table in seqTables {
      try require(try h.long("SELECT COUNT(*) FROM \(table) WHERE sync_seq = 0") == 0, "\(table) is re-armed")
    }
    for table in SyncSchema.pulledFlagTables {
      try require(try h.long("SELECT COUNT(*) FROM \(table) WHERE pulled = 1") == 0, "\(table) is re-armed")
    }
    let maxSeq = try seqTables.map { try h.long("SELECT COALESCE(MAX(sync_seq), 0) FROM \($0)") ?? 0 }.max() ?? 0
    try require(try (h.long("SELECT value FROM sync_sequences WHERE name = 'global'") ?? -1) >= maxSeq, "global sequence covers re-armed rows")
    try require(try h.long("SELECT value FROM sync_sequences WHERE name = 'pull_active'") == 0, "pull_active resets after re-arm")
    let floor = try h.count("tune_profiles") + h.count("telemetry_chunks") + h.count("ride_track_points")
    try require(try Int64(h.store.pendingCount()) >= floor, "re-armed rows are pending")
    try require(try h.long("SELECT updated_at FROM tune_profiles WHERE id = 'tune-1'") == tuneUpdatedAt, "re-arm keeps tune updated_at")
    try require(try h.long("SELECT updated_at FROM telemetry_chunks") == chunkUpdatedAt, "re-arm keeps chunk updated_at")
    try require(try h.long("SELECT updated_at FROM boards WHERE id = '\(boardId)'") == boardUpdatedAt, "re-arm keeps board updated_at")
  }

  do {
    let h = try Harness()
    try h.sql("INSERT INTO app_settings (key, value_json, updated_at) VALUES ('units', '\"imperial\"', 2000)")
    try require(try h.store.pendingCount() == 1, "local setting is pending")
    try h.apply(try page("core", 1, ["appSettings": [row("core", "appSettings", 0, ["valueJson": "\"older\"", "updatedAt": 1999])]]), nowMs)
    try require(try h.text("SELECT value_json FROM app_settings WHERE key = 'units'") == "\"imperial\"", "newer local row wins")
    try require(try h.store.pendingCount() == 1, "local row stays pending")
    try h.apply(try page("core", 2, ["appSettings": [row("core", "appSettings", 0, ["valueJson": "\"tie\"", "updatedAt": 2000])]]), nowMs)
    try require(try h.text("SELECT value_json FROM app_settings WHERE key = 'units'") == "\"tie\"", "ties go to the server")
    try require(try h.long("SELECT sync_seq FROM app_settings WHERE key = 'units'") == 0, "server row is not pending")
    try require(try h.store.pendingCount() == 0, "nothing pending after the tie")
  }

  do {
    let h = try Harness()
    try h.apply(try page(section("rides")), nowMs)
    try require(try h.text("SELECT name FROM boards WHERE id = '\(boardId)'") == "VESC Board", "placeholder name")
    try require(try h.long("SELECT updated_at FROM boards WHERE id = '\(boardId)'") == 0, "placeholder updated_at")
    try require(try h.long("SELECT deleted_at FROM boards WHERE id = '\(boardId)'") == nowMs, "placeholder is tombstoned")
    try require(try h.text("SELECT ble_id FROM boards WHERE id = '\(boardId)'") == nil, "placeholder has no ble_id")
    let key = try h.long("SELECT key FROM boards WHERE id = '\(boardId)'")
    try require(try h.long("SELECT board_key FROM telemetry_chunks") == key, "chunk uses placeholder key")
    try require(try h.long("SELECT board_key FROM ride_track_points") == key, "track point uses placeholder key")
    try h.apply(try page(section("core")), nowMs)
    try require(try h.text("SELECT name FROM boards WHERE id = '\(boardId)'") == "Onewheel", "real board replaces placeholder")
    try require(try h.long("SELECT deleted_at FROM boards WHERE id = '\(boardId)'") == nil, "real board restores placeholder")
    try require(try h.long("SELECT key FROM boards WHERE id = '\(boardId)'") == key, "board keeps its key")
  }

  do {
    let h = try Harness()
    try h.apply(try page(section("core")), nowMs)
    try require(try h.text("SELECT ble_id FROM boards WHERE id = '\(boardId)'") == nil, "pulled board has no ble_id")
    try require(try h.text("SELECT device_id FROM accessories WHERE accessory_id = 'acc-1'") == nil, "pulled accessory has no device_id")
    try h.sql("UPDATE boards SET ble_id = 'LOCAL-BLE' WHERE id = '\(boardId)'")
    try h.sql("UPDATE accessories SET device_id = 'LOCAL-DEVICE' WHERE accessory_id = 'acc-1'")
    let key = try h.long("SELECT key FROM boards WHERE id = '\(boardId)'")
    let later: Int64 = 9_000_000_000_000
    try h.apply(
      try page("core", 30, [
        "boards": [row("core", "boards", 0, ["name": "Renamed", "updatedAt": later])],
        "accessories": [row("core", "accessories", 0, ["name": "Front light", "updatedAt": later])],
      ]),
      nowMs
    )
    try require(try h.text("SELECT name FROM boards WHERE id = '\(boardId)'") == "Renamed", "board updates")
    try require(try h.text("SELECT ble_id FROM boards WHERE id = '\(boardId)'") == "LOCAL-BLE", "board keeps ble_id")
    try require(try h.long("SELECT key FROM boards WHERE id = '\(boardId)'") == key, "board keeps key")
    try require(try h.text("SELECT name FROM accessories WHERE accessory_id = 'acc-1'") == "Front light", "accessory updates")
    try require(try h.text("SELECT device_id FROM accessories WHERE accessory_id = 'acc-1'") == "LOCAL-DEVICE", "accessory keeps device_id")
  }

  do {
    let h = try Harness()
    let local = ["selectedBoardId", "wearComplication", "maintenanceJob.cleanup", "syncRidesEnabled"]
    for key in local {
      try h.sql("INSERT OR REPLACE INTO app_settings (key, value_json, updated_at) VALUES ('\(key)', '\"local\"', 10)")
    }
    try require(try h.store.pendingCount() == 0, "phone-local settings are never pushed")
    try h.apply(
      try page("core", 5, [
        "appSettings": local.map { ["key": $0, "valueJson": "\"remote\"", "updatedAt": 99] },
        "deleteActions": local.map { ["target": "appSetting", "key": $0, "deletedAt": 99] },
      ]),
      nowMs
    )
    for key in local {
      try require(try h.text("SELECT value_json FROM app_settings WHERE key = '\(key)'") == "\"local\"", "\(key) is never pulled")
    }
    try h.sql("INSERT OR REPLACE INTO app_settings (key, value_json, updated_at) VALUES ('units', '\"metric\"', 10)")
    try require(try h.store.pendingCount() == 1, "portable settings push")
  }

  do {
    let h = try Harness()
    try h.sql(
      "INSERT INTO telemetry_markers (occurred_at_ms, elapsed_realtime_ms, type, board_id, message, gap_ms) "
        + "VALUES (61000, 1, 'recording-started', NULL, NULL, NULL)"
    )
    try h.apply(try page(section("core")), nowMs)
    try h.apply(try page(section("rides")), nowMs)
    let tables = ["board_config_schemas", "board_config_revisions", "ride_track_points", "telemetry_markers", "vesc_fault_capture_samples"]
    let counts = try Dictionary(uniqueKeysWithValues: tables.map { ($0, try h.count($0)) })
    try require(counts["telemetry_markers"] == 2, "matching local marker dedupes the pulled one")
    try require(try h.long("SELECT COUNT(*) FROM telemetry_markers WHERE pulled = 0") == 1, "local marker stays local")
    let again = try h.apply(try page(section("rides")), nowMs)
    try h.apply(try page(section("core")), nowMs)
    for (table, expected) in counts {
      try require(try h.count(table) == expected, "\(table) dedupes on re-pull")
    }
    try require(!again.mutatedTables.contains(.rideTrackPoints), "re-pull leaves track points untouched")
    for table in SyncSchema.pulledFlagTables {
      let local: Int64 = table == "telemetry_markers" ? 1 : 0
      try require(try h.long("SELECT COUNT(*) FROM \(table) WHERE pulled = 0") == local, "\(table) pulled rows are flagged")
    }
    try require(try h.store.pendingCount() == 1, "only the local marker is pending")
  }

  do {
    let h = try Harness()
    try h.apply(
      try page("core", 3, [
        "appSettings": [
          ["key": "old", "valueJson": "1", "updatedAt": 1200],
          ["key": "new", "valueJson": "1", "updatedAt": 1400],
        ],
        "boards": [
          row("core", "boards", 0, ["updatedAt": 1200]),
          row("core", "boards", 1, ["id": "board-newer", "deletedAt": NSNull(), "updatedAt": 1400]),
          row("core", "boards", 1, ["id": "board-gone", "deletedAt": 1250, "updatedAt": 1250]),
        ],
      ]),
      nowMs
    )
    let deletes = try h.apply(
      try page("core", 4, [
        "deleteActions": [
          ["target": "appSetting", "key": "old", "deletedAt": 1300],
          ["target": "appSetting", "key": "new", "deletedAt": 1300],
          ["target": "board", "id": boardId, "deletedAt": 1300],
          ["target": "board", "id": "board-newer", "deletedAt": 1300],
          ["target": "board", "id": "board-gone", "deletedAt": 1300],
        ],
      ]),
      nowMs
    )
    try require(deletes.mutatedTables.isSuperset(of: [.appSettings, .boards]), "deletes mutate their tables")
    try require(deletes.mutatedSettingKeys == ["old"], "deletes report only the removed setting key")
    try require(try h.text("SELECT key FROM app_settings WHERE key = 'old'") == nil, "older row is deleted")
    try require(try h.text("SELECT key FROM app_settings WHERE key = 'new'") != nil, "newer row survives")
    try require(try h.long("SELECT deleted_at FROM boards WHERE id = '\(boardId)'") == 1300, "board is tombstoned")
    try require(try h.long("SELECT deleted_at FROM boards WHERE id = 'board-newer'") == 1300, "board tombstone beats newer offline rename")
    try require(try h.long("SELECT updated_at FROM boards WHERE id = 'board-newer'") == 1400, "board tombstone preserves newer updated_at")
    try require(try h.long("SELECT deleted_at FROM boards WHERE id = 'board-gone'") == 1250, "earlier tombstone is kept")

    let chunk = row("rides", "telemetryChunks")
    try h.apply(
      try page("rides", 5, [
        "favorites": [row("rides", "favorites")],
        "telemetryChunks": [
          chunk,
          chunk.merging(["minuteStartMs": 600000, "firstAtMs": 600100, "lastAtMs": 629900]) { _, new in new },
          chunk.merging(["minuteStartMs": 780000, "firstAtMs": 780100, "lastAtMs": 809900]) { _, new in new },
        ],
      ]),
      nowMs
    )
    let range = try h.apply(
      try page("rides", 6, [
        "deleteActions": [["target": "telemetryRange", "scope": "all", "startMs": 0, "endMs": 9_007_199_254_740_991, "deletedAt": 700000]],
      ]),
      nowMs
    )
    try require(range.mutatedTables.contains(.telemetryChunks), "range delete mutates chunks")
    try require(try h.count("telemetry_chunks") == 2, "favorite and newer chunk survive")
    try require(try h.long("SELECT COUNT(*) FROM telemetry_chunks WHERE minute_start_ms = 60000") == 1, "favorite chunk survives")
    try require(try h.long("SELECT COUNT(*) FROM telemetry_chunks WHERE minute_start_ms = 780000") == 1, "newer local chunk survives delayed unbounded pull")
    try require(try h.count("favorites") == 1, "favorite survives")
    try require(try h.count("sync_actions") == 0, "range delete writes no sync actions")
  }

  func trackFix(_ atMs: Int64) -> RideTrackFix {
    RideTrackFix(fixAtMs: atMs, latitudeE7: 10_000_000 + atMs, longitudeE7: 20_000_000, accuracyCm: 400,
                 gpsSpeedCentiMps: nil, bearingCentiDeg: nil, altitudeCm: nil)
  }
  func trackChunk(_ atMs: [Int64], updatedAt: Int64) throws -> [String: Any] {
    row("rides", "rideTrackChunks", 0, [
      "sampleCount": atMs.count, "firstAtMs": atMs.first!, "lastAtMs": atMs.last!, "updatedAt": updatedAt,
      "payload": try RideTrackChunkCodec.encode(atMs.map(trackFix)).base64EncodedString(),
    ])
  }
  func trackPoint(_ atMs: Int64) -> [String: Any] {
    row("rides", "rideTrackPoints", 0, ["fixAtMs": atMs, "latitudeE7": 10_000_000 + atMs, "longitudeE7": 20_000_000])
  }

  do {
    let h = try Harness()
    let fixes: [Int64] = [1_000, 2_000, 3_000]
    try h.apply(try page("rides", 1, ["rideTrackPoints": (fixes + [2_500]).map(trackPoint)]), nowMs)
    try require(try h.count("ride_track_points") == 4, "pulled points are stored")
    let result = try h.apply(try page("rides", 2, ["rideTrackChunks": [try trackChunk(fixes, updatedAt: 90_000)]]), nowMs)
    try require(result.mutatedTables.contains(.rideTrackChunks), "a pulled track chunk is reported")
    try require(try h.text("SELECT group_concat(fix_at_ms) FROM ride_track_points") == "2500", "a track chunk replaces only its own points")
    try h.apply(try page("rides", 3, ["rideTrackPoints": fixes.map(trackPoint)]), nowMs)
    try require(try h.count("ride_track_points") == 1, "late points do not return")
    try require(try h.queue.read(rideTrackPointCount) == 4, "every fix is counted once")
    try h.apply(try page("rides", 4, ["rideTrackChunks": [try trackChunk([1_000], updatedAt: 80_000)]]), nowMs)
    try require(try h.long("SELECT sample_count FROM ride_track_chunks") == 3, "an older track chunk loses")
    try require(try h.store.pendingCount() == 0, "pulled tracks are not pending")
  }

  do {
    let h = try Harness()
    try h.apply(try page("rides", 1, ["rideTrackPoints": [trackPoint(58_000)]]), nowMs)
    let result = try h.apply(try page("rides", 2, ["rideTrackChunks": [row("rides", "rideTrackChunks")]]), nowMs)
    try require(result.applied, "an undecodable track chunk still applies")
    try require(try h.count("ride_track_points") == 1 && h.count("ride_track_chunks") == 1, "an undecodable track chunk keeps the points")
  }

  do {
    let h = try Harness()
    try h.apply(try page("rides", 1, [
      "rideTrackChunks": [try trackChunk([1_000, 2_000, 3_000], updatedAt: 90_000)],
      "rideTrackPoints": [trackPoint(2_500), trackPoint(61_000)],
    ]), nowMs)
    try h.apply(try page("rides", 2, ["deleteActions": [
      ["target": "telemetryRange", "scope": "board", "boardId": boardId, "startMs": 1_500, "endMs": 2_999, "deletedAt": 100_000],
    ]]), nowMs)
    let kept = try h.queue.read { try fetchRideTrack($0, fromMs: 0, toMs: 100_000, boardId: boardId).map { $0["fix_at_ms"] as Int64 } }
    try require(kept == [1_000, 3_000, 61_000], "a pulled range delete reaches track chunks and points")
    try require(try h.count("sync_actions") == 0, "a pulled range delete writes no sync actions")
  }

  do {
    let h = try Harness()
    try h.apply(try page(section("core")), nowMs)
    try h.sql("INSERT INTO board_config_values (board_id, refloat_base_version, values_json, captured_at, schema_hash) VALUES ('\(boardId)', '1.0', '{}', 1, NULL)")
    try h.sql("INSERT INTO board_config_change_notices (board_id, detected_at, diffs_json) VALUES ('\(boardId)', 1, '[]')")
    let deleted = try h.apply(try page("core", 30, ["deleteActions": [["target": "board", "id": boardId, "deletedAt": 1300]]]), nowMs)
    let clearance = "SELECT cleared_at FROM board_warning_clearances WHERE board_id = '\(boardId)'"
    try require(try h.long(clearance) == 1300, "the pulled Board delete stamps its warning")
    for (deletedAt, stamp) in [(Int64(1_400), Int64(1_400)), (1_200, 1_400), (nowMs + 5_000, nowMs)] {
      try h.apply(try page("core", 30, ["deleteActions": [
        ["target": "boardWarning", "boardId": boardId, "kind": "battery-sag", "deletedAt": deletedAt],
      ]]), nowMs)
      try require(try h.long("\(clearance) AND kind = 'battery-sag'") == stamp, "a pulled delete stamps even without a row")
    }
    try require(deleted.mutatedTables.isSuperset(of: [.boards, .boardSettings, .boardWarnings, .alerts]), "board delete reports cascaded tables")
    for table in ["board_settings", "board_warnings", "alerts", "board_config_values", "board_config_change_notices"] {
      try require(try h.long("SELECT COUNT(*) FROM \(table) WHERE board_id = '\(boardId)'") == 0, "\(table) is cascaded")
    }
    try require(try h.long("SELECT deleted_at FROM boards WHERE id = '\(boardId)'") == 1300, "board is tombstoned")
    try require(try h.long("SELECT updated_at FROM boards WHERE id = '\(boardId)'") == 1300, "board delete advances updated_at")
    try require(try h.long("SELECT sync_seq FROM boards WHERE id = '\(boardId)'") == 0, "board delete is not pending")
    try h.apply(try page("core", 31, ["boards": [row("core", "boards", 0, ["updatedAt": 1250])]]), nowMs)
    try require(try h.long("SELECT deleted_at FROM boards WHERE id = '\(boardId)'") == 1300, "stale board cannot resurrect")
    try require(try h.store.pendingCount() == 0, "board delete leaves nothing pending")
  }

  do {
    let h = try Harness()
    try h.apply(try page("core", 10, ["boards": [row("core", "boards", 0, ["updatedAt": 1400, "deletedAt": NSNull()])]]), nowMs)
    try h.sql("INSERT INTO board_config_values (board_id, refloat_base_version, values_json, captured_at, schema_hash) VALUES ('\(boardId)', '1.0', '{}', 1, NULL)")
    try h.sql("INSERT INTO board_config_change_notices (board_id, detected_at, diffs_json) VALUES ('\(boardId)', 1, '[]')")
    try h.apply(
      try page("core", 11, [
        "boards": [row("core", "boards", 0, ["name": "Offline Rename", "updatedAt": 1400, "deletedAt": 1300])],
        "deleteActions": [["target": "board", "id": boardId, "deletedAt": 1300]],
      ]),
      nowMs
    )
    try require(try h.long("SELECT deleted_at FROM boards WHERE id = '\(boardId)'") == 1300, "renamed board converges to tombstone")
    try require(try h.long("SELECT updated_at FROM boards WHERE id = '\(boardId)'") == 1400, "renamed board keeps updated_at")
    try require(try h.long("SELECT COUNT(*) FROM board_config_values WHERE board_id = '\(boardId)'") == 0, "local config values cleaned up")
    try require(try h.long("SELECT COUNT(*) FROM board_config_change_notices WHERE board_id = '\(boardId)'") == 0, "local config notices cleaned up")
  }

  do {
    let h = try Harness()
    try h.apply(try page(section("rides")), nowMs)
    try require(try h.long("SELECT updated_at FROM boards WHERE id = '\(boardId)'") == 0, "placeholder starts at updated_at 0")
    try h.apply(try page("core", 30, ["deleteActions": [["target": "board", "id": boardId, "deletedAt": 1300]]]), nowMs)
    try require(try h.long("SELECT deleted_at FROM boards WHERE id = '\(boardId)'") == 1300, "placeholder takes the delete time")
    try require(try h.long("SELECT updated_at FROM boards WHERE id = '\(boardId)'") == 1300, "placeholder updated_at advances")
    try h.apply(try page("core", 31, ["boards": [row("core", "boards", 0)]]), nowMs)
    try require(try h.long("SELECT deleted_at FROM boards WHERE id = '\(boardId)'") == 1300, "stale board cannot restore the placeholder")
    try require(try h.text("SELECT name FROM boards WHERE id = '\(boardId)'") == "VESC Board", "placeholder keeps its name")
  }

  do {
    let h = try Harness()
    let before = try h.totalRows()
    let stale = h.fence.ticket()
    h.fence.fence {}
    try require(try h.applier.apply(try page(section("core")), fenceTicket: stale, binding: h.binding, nowMs: nowMs) == .fenced, "stale ticket is fenced")
    let otherAccount = SyncBinding(accountId: "acct-2", serverBaseUrl: h.binding.serverBaseUrl, boundAt: h.binding.boundAt, replicaId: h.binding.replicaId)
    try require(try h.apply(try page(section("core")), nowMs, binding: otherAccount) == .fenced, "other account is fenced")
    let otherServer = SyncBinding(accountId: h.binding.accountId, serverBaseUrl: "https://other.example", boundAt: h.binding.boundAt, replicaId: h.binding.replicaId)
    try require(try h.apply(try page(section("rides")), nowMs, binding: otherServer) == .fenced, "other server is fenced")
    try h.store.clearBindingAndCursors()
    try require(try h.apply(try page(section("core")), nowMs) == .fenced, "missing binding is fenced")
    try require(try h.totalRows() == before, "fenced pulls write nothing")
    try require(try (h.long("SELECT value FROM sync_sequences WHERE name = 'pull_active'") ?? 0) == 0, "fenced pulls never set pull_active")
  }

  do {
    let h = try Harness()
    let mixed = try h.apply(
      try page("core", 15, [
        "futureWidgets": [["id": "w-1", "name": "Widget"]],
        "boards": [row("core", "boards", 0)],
        "deleteActions": [["target": "futureWidget", "id": "w-1", "deletedAt": 5000]],
      ]),
      nowMs
    )
    try require(mixed.applied, "unknown tables and delete targets do not reject a pull page")
    try require(try h.text("SELECT name FROM boards WHERE id = '\(boardId)'") == "Onewheel", "known rows alongside unknown tables still apply")
    try require(try h.store.readPullCursor(.core) == 15, "readable cursor keeps after_seq")
    let missingTarget = String(
      data: try JSONSerialization.data(withJSONObject: [
        "tier": "core",
        "nextSeq": 16,
        "hasMore": false,
        "rows": ["deleteActions": [["deletedAt": 5000]]],
      ]),
      encoding: .utf8
    )!
    try require(SyncPullPage.parse(missingTarget) == nil, "delete action without a target still fails parsing")

    try h.sql("UPDATE sync_pull_cursors SET readable = '' WHERE tier = 'core'")
    try require(try h.store.readPullCursor(.core) == 0, "empty readable resets pull cursor to 0")

    let partial = syncPullReadable(.core).dropLast().joined(separator: ",")
    try h.sql("UPDATE sync_pull_cursors SET readable = '\(partial)' WHERE tier = 'core'")
    try require(try h.store.readPullCursor(.core) == 0, "incomplete readable resets pull cursor to 0")

    let superset = (syncPullReadable(.core) + ["futureWidgets"]).joined(separator: ",")
    try h.sql("UPDATE sync_pull_cursors SET readable = '\(superset)' WHERE tier = 'core'")
    try require(try h.store.readPullCursor(.core) == 15, "superset readable keeps after_seq")
  }

  do {
    let h = try Harness()
    func pull(_ seq: Int64, _ lastObservedAtMs: Int64, _ clearedAtMs: Int64?, _ updatedAt: Int64, dismissed: Bool = false) throws {
      let overrides: [String: Any] = [
        "lastObservedAtMs": lastObservedAtMs, "clearedAtMs": clearedAtMs.map { $0 as Any } ?? NSNull(), "updatedAt": updatedAt,
        "dismissed": dismissed,
      ]
      try h.apply(try page("rides", seq, ["vescFaultOccurrences": [row("rides", "vescFaultOccurrences", 0, overrides)]]), nowMs)
    }
    func stored() throws -> [Int64?] {
      try ["last_observed_at", "cleared_at", "dismissed", "updated_at", "sync_seq"].map {
        try h.long("SELECT \($0) FROM vesc_fault_occurrences WHERE id = 'fault-1'")
      }
    }
    try pull(1, 2_000, 2_100, 10)
    try pull(2, 1_500, nil, 20, dismissed: true)
    try require(try stored() == [2_000, 2_100, 1, 20, 0], "a newer row cannot reopen or rewind the fault")
    try pull(3, 2_050, 2_200, 30)
    try require(try stored() == [2_050, 2_100, 0, 30, 0], "the earliest clearance wins")
    try pull(4, 2_050, 2_060, 40)
    try require(try stored() == [2_050, 2_060, 0, 40, 0], "an earlier pulled clearance is applied")
    for seq: Int64 in [5, 6] { try pull(seq, 2_050, 2_060, 40) }
    try require(try stored() == [2_050, 2_060, 0, 40, 0], "the merge settles")
    try require(try h.store.pendingCount() == 0, "a merged row never uploads by itself")
  }
}
