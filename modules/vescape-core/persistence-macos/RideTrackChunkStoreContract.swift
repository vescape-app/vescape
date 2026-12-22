import Foundation
import GRDB

/// @parity /modules/vescape-core/persistence-jvm/src/test/kotlin/expo/modules/vescapecore/telemetry/RideTrackChunkStoreHostTest.kt `RideTrackChunkStoreHostTest`
func runRideTrackChunkStoreContract() throws {
  let minute: Int64 = 60_000
  let t0 = 100 * minute
  let board = "board-a"
  let other = "board-b"
  let now = t0 + 60 * minute
  let gapMs = 5 * minute

  func fresh() throws -> DatabaseQueue {
    let queue = try DatabaseQueue()
    try VescapeDatabase.migrator.migrate(queue)
    try queue.write { try $0.execute(sql: "INSERT INTO boards (id,name,created_at) VALUES (?,'Board A',1),(?,'Board B',2)", arguments: [board, other]) }
    return queue
  }
  func point(_ atMs: Int64, _ boardId: String? = board, step: Int = 0) -> RideTrackPoint {
    RideTrackPoint(
      boardId: boardId, fixAtMs: atMs, latitudeE7: Int64(10_000_000 + step * 311), longitudeE7: Int64(20_000_000 - step * 97),
      accuracyCm: step % 7 == 0 ? nil : step % 5 == 0 ? 9_000 : 400, gpsSpeedCentiMps: step % 4 == 0 ? nil : 500 + step,
      bearingCentiDeg: step % 3 == 0 ? nil : step * 100 % 36_000, altitudeCm: step % 6 == 0 ? nil : 1_000 - step
    )
  }
  func recording(_ boardId: String?, from: Int64 = t0, minutes: Int = 3) -> [RideTrackPoint] {
    (0..<(minutes * 60)).map { point(from + Int64($0) * 1_000, boardId, step: $0) }
  }
  func insert(_ queue: DatabaseQueue, _ points: [RideTrackPoint]) throws {
    try queue.write { db in for point in points { try insertRideTrackPoint(db, point) } }
  }
  func pack(_ queue: DatabaseQueue, _ boardId: String?, _ minuteStartMs: Int64) throws {
    _ = try queue.write { try packRideTrackMinute($0, TelemetryMinuteKey(boardId: boardId, minuteStartMs: minuteStartMs)) }
  }
  func scope(_ queue: DatabaseQueue, nowMs: Int64 = now) -> MaintenanceJobScope {
    let fence = DatabaseReplacementFence()
    return MaintenanceJobScope(writer: { queue }, fence: fence, ticket: fence.ticket(), nowMs: { nowMs })
  }
  @discardableResult
  func drain(_ queue: DatabaseQueue, nowMs: Int64 = now, onFailure: (ChunkSealFailure) -> Void = { _ in }) throws -> TelemetryDrainResult {
    try drainTelemetryBuffer(scope(queue, nowMs: nowMs), gapMs: gapMs, onFailure: onFailure)
  }
  func long(_ queue: DatabaseQueue, _ sql: String) throws -> Int64 { try queue.read { try Int64.fetchOne($0, sql: sql) ?? -1 } }
  func points(_ queue: DatabaseQueue) throws -> Int64 { try long(queue, "SELECT COUNT(*) FROM ride_track_points") }
  func chunks(_ queue: DatabaseQueue) throws -> Int64 { try long(queue, "SELECT COUNT(*) FROM ride_track_chunks") }
  func plain(_ rows: [Row]) -> [String] { rows.map { "\(rideTrackPoint($0))" } }
  func plain(_ points: [RideTrackPoint]) -> [String] { points.map { "\($0)" } }
  func track(_ queue: DatabaseQueue, _ boardId: String?, limit: Int = 10_000) throws -> [String] {
    plain(try queue.read { try fetchRideTrack($0, fromMs: 0, toMs: now, boardId: boardId, limit: limit) })
  }
  func exported(_ db: Database, _ boardId: String?, page: Int) throws -> [String] {
    var result: [String] = []
    var afterMs = Int64.min, afterId = Int64.min
    while true {
      let rows = try rideTrackPage(db, fromMs: t0 + 5_500, toMs: t0 + 2 * minute + 30_000, boardId: boardId, allBoards: false,
                                   afterMs: afterMs, afterId: afterId, limit: page)
      guard let last = rows.last else { return result }
      result += plain(rows)
      afterMs = last["fix_at_ms"]
      afterId = last["id"]
    }
  }
  func reads(_ queue: DatabaseQueue) throws -> [String: String] {
    try queue.read { db in
      var result: [String: String] = [:]
      for owner in [board, other, nil, "board-missing"] as [String?] {
        let name = owner ?? "nil"
        result["range \(name)"] = plain(try fetchRideTrack(db, fromMs: t0 + 30_500, toMs: t0 + 90_000, boardId: owner)).sorted().joined()
        for page in [1, 7, 500] { result["export \(name) by \(page)"] = try exported(db, owner, page: page).joined() }
      }
      result["limited"] = plain(try fetchRideTrack(db, fromMs: 0, toMs: Int64.max, boardId: board, limit: 70)).joined()
      result["count"] = "\(try rideTrackPointCount(db))"
      result["first"] = "\(String(describing: try firstRideTrackAt(db)))"
      result["last"] = "\(String(describing: try lastRideTrackAt(db)))"
      for at in [0, t0, t0 + 500, t0 + 59_500, t0 + 3 * minute] {
        result["first from \(at)"] = "\(String(describing: try firstRideTrackAtOrAfter(db, at)))"
      }
      for at in [t0 - 1, t0 + 59_500, now] { result["last before \(at)"] = "\(String(describing: try lastSampleAtOrBefore(db, nowMs: at)))" }
      result["exists"] = "\(try rideTrackPointExists(db, fixAtMs: t0 + 1_000, boardId: board))"
      result["exists on another Board"] = "\(try rideTrackPointExists(db, fixAtMs: t0 + 1_000, boardId: "board-missing"))"
      result["exists between fixes"] = "\(try rideTrackPointExists(db, fixAtMs: t0 + 1_500, boardId: board))"
      result["precise"] = "\(String(describing: try firstPreciseRideTrackFix(db, fromMs: t0 + 34_500, toMs: t0 + 90_000)?.fixAtMs))"
      result["closed ride"] = "\(String(describing: try activeRideStartMs(db, nowMs: t0 + 3 * minute, gapMs: gapMs)))"
      return result
    }
  }
  func requireSameReads(_ expected: [String: String], _ queue: DatabaseQueue, _ label: String) throws {
    let actual = try reads(queue)
    for (name, value) in expected { try require(actual[name] == value, "\(label): \(name) differs") }
  }

  do {
    let queue = try fresh()
    for owner in [board, other, nil] as [String?] { try insert(queue, recording(owner, minutes: owner == other ? 2 : 3)) }
    try insert(queue, [point(t0 + 4_000, step: 99)])
    let before = try reads(queue)
    try pack(queue, board, t0)
    try requireSameReads(before, queue, "half packed")
    let result = try drain(queue)
    try require(result == TelemetryDrainResult(minutes: 7, sealedMinutes: 7, failures: 0, yielded: false), "track drain \(result)")
    try require(try points(queue) == 0 && chunks(queue) == 8, "every closed track minute is one chunk")
    try requireSameReads(before, queue, "packed")
    try require(try drain(queue) == TelemetryDrainResult(minutes: 0, sealedMinutes: 0, failures: 0, yielded: false), "second track drain is a no-op")
  }

  do {
    let queue = try fresh()
    try insert(queue, recording(board, minutes: 1).enumerated().filter { $0.offset != 30 }.map(\.element))
    try drain(queue)
    try insert(queue, [point(t0 + 30_000, step: 30), point(t0 + 5_000, step: 5)])
    try drain(queue)
    try require(try points(queue) == 0 && chunks(queue) == 1, "late fixes join their chunk")
    try require(try track(queue, board) == plain(recording(board, minutes: 1)), "a repeated fix does not come back")
  }

  do {
    let queue = try fresh()
    try insert(queue, recording(board))
    let result = try drain(queue, nowMs: t0 + 3 * minute)
    try require(result == TelemetryDrainResult(minutes: 2, sealedMinutes: 0, failures: 0, yielded: true), "packing waits for the ride to end")
    try require(try points(queue) == 180, "a yielded pack writes nothing")
  }

  do {
    let queue = try fresh()
    try insert(queue, recording(board, minutes: 1))
    try drain(queue)
    try queue.write { try $0.execute(sql: "UPDATE ride_track_chunks SET payload = X'7F'") }
    try insert(queue, [point(t0 + 500)])
    var failures: [ChunkSealFailure] = []
    let result = try drain(queue) { failures.append($0) }
    try require(result == TelemetryDrainResult(minutes: 1, sealedMinutes: 0, failures: 1, yielded: false), "undecodable track chunk \(result)")
    try require(failures.map(\.operation) == ["ride_track_pack"], "the failure names its operation")
    try require(failures.map(\.key) == [TelemetryMinuteKey(boardId: board, minuteStartMs: t0)], "the failure names its minute")
    try require(try points(queue) == 1, "an undecodable chunk keeps its late points")
  }

  do {
    let queue = try fresh()
    try insert(queue, recording(board))
    for at in [t0, t0 + minute] {
      try queue.write { try $0.execute(sql: """
        INSERT INTO telemetry_frames (captured_at_ms, elapsed_realtime_ms, board_id, flags, changed_mask_1, changed_mask_2,
          speed_centi_kmh, battery_voltage_mv, motor_current_ma, battery_current_ma, duty_permille, erpm, odometer_cm)
        VALUES (?, 0, ?, 1, 2147483647, 0, 2000, 80000, 1000, 500, 100, 1000, 1)
        """, arguments: [at, board]) }
    }
    try drain(queue)
    try rebuildRideSummaries(queue)
    func firstBucket() throws -> Row? {
      try queue.read { try Row.fetchOne($0, sql: "SELECT * FROM telemetry_minute_buckets WHERE bucket_start_ms = ?", arguments: [t0]) }
    }
    let bucket = try firstBucket()
    try require((bucket?["gps_point_count"] as Int? ?? 0) > 0, "the summary counts its fixes")

    try queue.write { try $0.execute(sql: "UPDATE ride_track_chunks SET payload = X'7F' WHERE minute_start_ms = ?", arguments: [t0]) }
    let late = point(t0 + 500)
    try insert(queue, [late])
    let readable = [late] + recording(board).dropFirst(60)
    try require(try track(queue, board) == plain(readable), "an unreadable chunk hides only itself")
    try queue.read { db in
      let selected = readable.filter { $0.fixAtMs >= t0 + 5_500 && $0.fixAtMs <= t0 + 2 * minute + 30_000 }
      try require(try exported(db, board, page: 7) == plain(selected), "an export skips the unreadable chunk")
      try require(try firstRideTrackAtOrAfter(db, t0 + 1_000) == t0 + 59_000, "an unreadable chunk still marks its time")
      try require(try !rideTrackPointExists(db, fixAtMs: t0 + 1_000, boardId: board), "an unreadable fix is not found")
      try require(try firstPreciseRideTrackFix(db, fromMs: t0 + 1_000, toMs: t0 + 59_000) == nil, "an unreadable chunk has no precise fix")
    }

    try rebuildRideSummaries(queue)
    try queue.write { try refreshBucketRoutePreview($0, bucketStartMs: t0, boardId: board) }
    try require(try firstBucket() == bucket, "an unreadable minute keeps its stored summary")

    let cut = TelemetryTimeRange(startMs: t0 + 30_000, endMs: t0 + minute + 29_999)
    _ = try queue.write { try TelemetryMaintenancePersistence.deleteRangesUnlogged($0, [cut], boardId: board, allBoards: false) }
    let kept = readable.filter { $0.fixAtMs < cut.startMs || $0.fixAtMs > cut.endMs }
    try require(try track(queue, board) == plain(kept) && chunks(queue) == 3, "a partial delete reaches everything else")
    let covering = TelemetryTimeRange(startMs: t0, endMs: t0 + minute - 1)
    _ = try queue.write { try TelemetryMaintenancePersistence.deleteRangesUnlogged($0, [covering], boardId: board, allBoards: false) }
    try require(try chunks(queue) == 2, "a covering delete removes an unreadable chunk")
  }

  do {
    let queue = try fresh()
    try insert(queue, recording(board, minutes: 1))
    try queue.write { try $0.execute(sql: "UPDATE ride_track_points SET pulled = 1, accuracy_cm = 3000000000") }
    let result = try drain(queue)
    try require(result == TelemetryDrainResult(minutes: 1, sealedMinutes: 0, failures: 1, yielded: false), "unpackable fixes \(result)")
    try require(try points(queue) == 60 && chunks(queue) == 0, "unpackable fixes stay as points")
    try require(try long(queue, "SELECT COUNT(*) FROM sync_sequences WHERE name = 'pull_active' AND value = 1") == 0, "a failed pack leaves sync triggers on")
  }

  do {
    let queue = try fresh()
    for owner in [board, other] { try insert(queue, recording(owner)) }
    for at in [t0, t0 + minute] { try pack(queue, board, at) }
    let cut = TelemetryTimeRange(startMs: t0 + 30_000, endMs: t0 + 2 * minute + 29_999)
    _ = try queue.write { try TelemetryMaintenancePersistence.deleteRangesUnlogged($0, [cut], boardId: board, allBoards: false) }
    let kept = recording(board).filter { $0.fixAtMs < cut.startMs || $0.fixAtMs > cut.endMs }
    try require(try track(queue, board) == plain(kept), "a range delete reaches chunks and points")
    try require(try chunks(queue) == 1, "the fully covered minute's chunk is gone")
    try require(try long(queue, "SELECT last_at_ms FROM ride_track_chunks") == t0 + 29_000, "the cut chunk reports its new end")
    try require(try track(queue, other).count == 180, "another Board's track is untouched")
    try pack(queue, other, t0)
    _ = try queue.write {
      try TelemetryMaintenancePersistence.deleteRangesUnlogged($0, [TelemetryTimeRange(startMs: 0, endMs: now)], boardId: nil, allBoards: true)
    }
    try require(try queue.read(rideTrackPointCount) == 0, "an all-Boards delete reaches both forms")

    let favorite = TelemetryTimeRange(startMs: t0 + 10_000, endMs: t0 + 19_999)
    for protected in [[favorite], []] {
      try insert(queue, recording(board))
      try pack(queue, board, t0)
      try TelemetryMaintenancePersistence(writer: queue).clear(protectedRanges: protected)
      try require(try queue.read(rideTrackPointCount) == protected.count * 10, "Clear History keeps only protected fixes")
    }
  }

  do {
    let queue = try fresh()
    let store = SyncStore(databaseProvider: { queue }, tables: [.rideTrackChunks])
    try store.bindAccount(accountId: "acct-1", serverBaseUrl: "https://sync.example", nowMs: 1)
    try insert(queue, recording(board, minutes: 2))
    try queue.write { try $0.execute(sql: "UPDATE ride_track_points SET pulled = 1 WHERE fix_at_ms < ?", arguments: [t0 + minute]) }
    try drain(queue)
    try require(try store.pendingCount() == 1, "a pulled minute stays local")
    try require(try long(queue, "SELECT sync_seq + updated_at FROM ride_track_chunks WHERE minute_start_ms = \(t0)") == 0, "a pulled minute has no stamps")
    try require(try long(queue, "SELECT value FROM sync_sequences WHERE name = 'pull_active'") == 0, "packing resets pull_active")

    let stampSql = "SELECT updated_at FROM ride_track_chunks WHERE minute_start_ms = \(t0 + minute)"
    let stamped = try long(queue, stampSql)
    try insert(queue, [point(t0 + minute + 500)])
    try queue.write { try $0.execute(sql: "UPDATE ride_track_points SET pulled = 1") }
    try drain(queue)
    try require(try long(queue, stampSql) == stamped, "a pulled point joins without a new change time")

    try insert(queue, [point(t0 + 500)])
    try drain(queue)
    try require(try store.pendingCount() == 2, "a fix from this phone makes the minute upload")
  }

  do {
    let queue = try fresh()
    let store = SyncStore(databaseProvider: { queue })
    try store.bindAccount(accountId: "acct-1", serverBaseUrl: "https://sync.example", nowMs: 1)
    try insert(queue, recording(board, minutes: 1))
    try pack(queue, board, t0)
    try insert(queue, recording(board, from: t0 + minute, minutes: 1))
    try store.bindAccount(accountId: "acct-2", serverBaseUrl: "https://sync.example", nowMs: 2)
    try drain(queue)
    try require(try chunks(queue) == 2, "both minutes are packed")
    try require(try store.pendingCount() == 0, "another Account never receives a previous Account's track")
    try insert(queue, recording(board, from: t0 + 2 * minute, minutes: 1))
    try drain(queue)
    try require(try store.pendingCount() == 1, "the new Account's own track uploads")
  }

  do {
    let queue = try fresh()
    let job = TelemetryStorageJob()
    let jobScope = scope(queue)
    try require(try !job.hasWork(jobScope, settings: [:]), "no work without closed minutes")
    try insert(queue, recording(board, minutes: 1))
    try require(try job.hasWork(jobScope, settings: [:]), "a closed track minute is work")
    guard case .completed = try job.run(jobScope, settings: [:]) else { throw Failure(description: "track packing completes") }
    try require(try !job.hasWork(jobScope, settings: [:]), "packed tracks leave no work")
    try require(try queue.read { try firstPreciseRideTrackFix($0, fromMs: now, toMs: now + minute) } == nil, "no fix outside the track")
  }
}
