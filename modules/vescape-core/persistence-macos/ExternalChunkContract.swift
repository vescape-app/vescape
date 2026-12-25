import Foundation
import GRDB
import VescapeCore

private let minute: Int64 = 60_000
private let hour: Int64 = 60 * minute
private let board = "board-a"
private let other = "board-b"
private let fence = DatabaseReplacementFence()

private func migrated(_ queue: DatabaseQueue) throws -> DatabaseQueue {
  try VescapeDatabase.migrator.migrate(queue)
  return queue
}

func watchSample(_ atMs: Int64, _ speed: Int64 = 7_000) -> TelemetrySample {
  TelemetrySample(
    capturedAtMs: atMs, elapsedRealtimeMs: 0, canId: 9, flags: Int32(TELEMETRY_FLAG_KEYFRAME),
    values: [speed, 70_000, 2_000, 1_000, 200] + [Int64?](repeating: 3, count: TELEMETRY_CHUNK_VALUE_COLUMNS - 5))
}

func watchFix(_ atMs: Int64, _ latitudeE7: Int64 = 530_000_000) -> RideTrackFix {
  RideTrackFix(
    fixAtMs: atMs, latitudeE7: latitudeE7, longitudeE7: 210_000_000, accuracyCm: 500, gpsSpeedCentiMps: 600, bearingCentiDeg: nil,
    altitudeCm: nil)
}

func chunk(_ boardId: String?, _ samples: [TelemetrySample]) throws -> ExternalChunk {
  ExternalChunk(
    boardId: boardId, minuteStartMs: telemetryMinuteStart(samples[0].capturedAtMs), codecVersion: TelemetryChunkCodec.version,
    payload: try TelemetryChunkCodec.encode(samples))
}

func chunk(_ boardId: String?, _ fixes: [RideTrackFix]) throws -> ExternalChunk {
  ExternalChunk(
    boardId: boardId, minuteStartMs: telemetryMinuteStart(fixes[0].fixAtMs), codecVersion: RideTrackChunkCodec.version,
    payload: try RideTrackChunkCodec.encode(fixes))
}

func noisySamples(_ fromMs: Int64, _ count: Int) -> [TelemetrySample] {
  var state = UInt64(fromMs) &+ 0x9E37_79B9_7F4A_7C15
  func next() -> Int64 {
    state ^= state << 13
    state ^= state >> 7
    state ^= state << 17
    return Int64(Int32(truncatingIfNeeded: state))
  }
  return (0..<count).map { index in
    TelemetrySample(
      capturedAtMs: fromMs + Int64(index) * 2, elapsedRealtimeMs: 0, canId: 9, flags: Int32(TELEMETRY_FLAG_KEYFRAME),
      values: (0..<TELEMETRY_CHUNK_VALUE_COLUMNS).map { _ in next() })
  }
}

private func gapMarker(_ atMs: Int64) -> ExternalMarker {
  ExternalMarker(occurredAtMs: atMs, elapsedRealtimeMs: 0, type: "gap", boardId: nil, message: nil, gapMs: nil)
}

extension DatabaseQueue {
  fileprivate func ingest(
    _ telemetry: [ExternalChunk] = [], _ rideTrack: [ExternalChunk] = [], _ markers: [ExternalMarker] = [], epoch: String? = nil,
    isRecording: () -> Bool = { false }
  ) throws -> ExternalChunkIngestResult {
    try ingestExternalChunks(
      writer: { self }, epoch: try epoch ?? externalIngestEpoch(self),
      batch: ExternalChunkBatch(batchId: UUID().uuidString, telemetry: telemetry, rideTrack: rideTrack, markers: markers), nowMs: 10_000 * minute,
      liveFaultId: { _ in nil }, isRecording: isRecording)
  }

  fileprivate func range() throws -> RideSummariesDirtyRange? { try read { try pendingRideSummariesRange($0) } }

  fileprivate func rows(_ sql: String) throws -> [Row] { try read { try Row.fetchAll($0, sql: sql) } }

  fileprivate func samples(_ owner: String?, _ minuteStartMs: Int64) throws -> [TelemetrySample] {
    try write { db in
      try telemetryChunks.stored(db, boardKey: owner.map { try resolveBoardKey(db, $0) }, minuteStartMs: minuteStartMs)
    }
  }

  fileprivate func fixes(_ owner: String?, _ minuteStartMs: Int64) throws -> [RideTrackFix] {
    try write { db in
      try rideTrackChunks.stored(db, boardKey: owner.map { try resolveBoardKey(db, $0) }, minuteStartMs: minuteStartMs)
    }
  }

  fileprivate func chunkStates() throws -> [Row] {
    try rows("""
      SELECT minute_start_ms, payload, sync_seq, updated_at FROM telemetry_chunks
      UNION ALL SELECT minute_start_ms, payload, sync_seq, updated_at FROM ride_track_chunks
      """)
  }

  fileprivate func insertPhoneFrame(_ atMs: Int64, _ speed: Int, keyframe: Bool, owner: String? = board) throws {
    let voltage: Int? = keyframe ? 80_000 : nil
    try write {
      try $0.execute(sql: """
        INSERT INTO telemetry_frames (captured_at_ms, elapsed_realtime_ms, board_id, flags, changed_mask_1, changed_mask_2, speed_centi_kmh, battery_voltage_mv)
        VALUES (?, ?, ?, ?, ?, 0, ?, ?)
        """, arguments: [atMs, atMs, owner, keyframe ? 1 : 0, keyframe ? (1 << TELEMETRY_CHUNK_VALUE_COLUMNS) - 1 : 1, speed, voltage])
    }
  }

  fileprivate func insertBoard(_ id: String, deletedAt: Int64? = nil) throws {
    try write {
      try $0.execute(sql: "INSERT INTO boards (id, name, created_at, deleted_at) VALUES (?, ?, 1, ?)", arguments: [id, id, deletedAt])
    }
  }
}

/// @parity /modules/vescape-core/persistence-jvm/src/test/kotlin/expo/modules/vescapecore/telemetry/ExternalChunkIngestHostTest.kt
func runExternalChunkIngestContract() throws {
  let t0 = 100 * minute

  do {
    let queue = try migrated(DatabaseQueue())
    try queue.insertBoard(board)
    try queue.insertPhoneFrame(t0 - 30_000, 100, keyframe: true)
    try queue.insertPhoneFrame(t0 + 1_000, 200, keyframe: false)
    try queue.insertPhoneFrame(t0 + 59_000, 300, keyframe: false)
    try queue.insertPhoneFrame(t0 + minute + 1_000, 400, keyframe: false)
    try queue.insertPhoneFrame(t0 + 2 * minute + 1_000, 500, keyframe: false)
    try queue.insertPhoneFrame(t0 + 2 * minute + 5_000, 600, keyframe: true)
    try queue.insertPhoneFrame(t0 + 3 * minute, 700, keyframe: false)
    try queue.insertPhoneFrame(t0, 1, keyframe: true, owner: nil)
    try queue.insertPhoneFrame(t0 + minute, 2, keyframe: false, owner: nil)
    try require(try queue.ingest([chunk(board, [watchSample(t0 + 30_000)])]) == .committed(changed: true), "handoff minute commits")
    let buffered = try queue.rows("SELECT captured_at_ms FROM telemetry_frames WHERE board_id IS NOT NULL ORDER BY captured_at_ms")
    try require(buffered.map { $0[0] as Int64 } == [t0 - 30_000, t0 + 3 * minute], "the chain is materialized through the next keyframe")
    try require(try queue.rows("SELECT 1 FROM telemetry_frames WHERE board_id IS NULL").count == 2, "another owner's buffer is untouched")
    try queue.write { try sealTelemetryMinute($0, TelemetryMinuteKey(boardId: board, minuteStartMs: t0 + 3 * minute)) }
    let all = try (0...3).flatMap { try queue.samples(board, t0 + Int64($0) * minute) }
    try require(all.map { $0.values[0] } == [200, 7_000, 300, 400, 500, 600, 700], "speeds interleave")
    try require(all.map { $0.values[1] } == [80_000, 70_000, 80_000, 80_000, 80_000, 80_000, 80_000], "phone samples keep the phone's voltage")
  }

  do {
    let queue = try migrated(DatabaseQueue())
    try queue.insertBoard(board)
    try queue.insertPhoneFrame(t0 - 1_000, 100, keyframe: true)
    try queue.insertPhoneFrame(t0 + minute, 200, keyframe: false)
    _ = try queue.ingest([chunk(board, [watchSample(t0 + 30_000)])])
    try queue.write { try sealTelemetryMinute($0, TelemetryMinuteKey(boardId: board, minuteStartMs: t0 + minute)) }
    try require(try queue.samples(board, t0 + minute).map { Array($0.values.prefix(2)) } == [[200, 80_000]],
                "a chain that crosses a minute without phone frames survives")
  }

  do {
    let queue = try migrated(DatabaseQueue())
    try queue.insertBoard(board)
    try queue.insertPhoneFrame(t0 + 1_000, 100, keyframe: true)
    try queue.write { db in
      try insertRideTrackPoint(db, RideTrackPoint(
        boardId: board, fixAtMs: t0 + 10_000, latitudeE7: 520_000_000, longitudeE7: 210_000_000, accuracyCm: 500, gpsSpeedCentiMps: 500,
        bearingCentiDeg: nil, altitudeCm: nil))
      try insertMarker(db, ["occurredAtMs": t0, "elapsedRealtimeMs": 1, "type": "gap", "message": "m", "gapMs": 5])
    }
    let telemetry = [
      try chunk(board, [watchSample(t0 + 40_000), watchSample(t0 + 1_000), watchSample(t0 + 20_000)]),
      try chunk(board, [watchSample(t0 + 50_000), watchSample(t0 + 20_000, 1)]),
    ]
    let track = [
      try chunk(board, [watchFix(t0 + 30_000), watchFix(t0 + 5_000), watchFix(t0 + 15_000), watchFix(t0 + 15_001)]),
      try chunk(board, [watchFix(t0 + 4_999), watchFix(t0 + 30_000)]),
    ]
    func stop(_ elapsedRealtimeMs: Int64) -> ExternalMarker {
      ExternalMarker(occurredAtMs: t0 + 50_000, elapsedRealtimeMs: elapsedRealtimeMs, type: "recording_stop", boardId: board, message: nil, gapMs: nil)
    }
    let markers = [stop(7), stop(9), ExternalMarker(occurredAtMs: t0, elapsedRealtimeMs: 7, type: "gap", boardId: nil, message: "m", gapMs: 5)]
    try require(try queue.ingest(telemetry, track, markers) == .committed(changed: true), "merge commits")
    let samples = try queue.samples(board, t0)
    try require(samples.map { $0.capturedAtMs - t0 } == [1_000, 20_000, 40_000, 50_000], "samples are sorted and deduplicated")
    try require(samples.map { $0.values[0] } == [100, 7_000, 7_000, 7_000], "the phone sample wins a tie")
    let fixes = try queue.fixes(board, t0)
    try require(fixes.map { $0.fixAtMs - t0 } == [4_999, 10_000, 15_001, 30_000], "phone fixes win within five seconds")
    try require(fixes[1].latitudeE7 == 520_000_000, "the phone fix is kept")
    try require(try queue.rows("SELECT 1 FROM ride_track_points").isEmpty, "buffered fixes are packed")
    let chunks = try queue.chunkStates()
    try require(chunks.count == 2 && chunks.allSatisfy { ($0["sync_seq"] as Int64) > 0 }, "chunks upload")
    let stored = try queue.rows("SELECT * FROM telemetry_markers ORDER BY id")
    try require(stored.count == 2 && stored.allSatisfy { ($0["pulled"] as Int64) == 0 }, "markers are deduplicated and upload")
    let range = try queue.range()
    try require(range?.fromMs == t0 && range?.toMs == t0 + minute, "the dirty range covers the minute")
    for _ in 0..<2 {
      try require(try queue.ingest(telemetry.reversed(), track.reversed(), markers) == .committed(changed: false), "a retry changes nothing")
    }
    try require(try queue.chunkStates() == chunks, "a retry rewrites no chunk")
    try require(try queue.rows("SELECT * FROM telemetry_markers ORDER BY id") == stored, "a retry adds no marker")
    try require(try queue.range() == range, "a no-op retry leaves the pending range alone")
  }

  do {
    let queue = try migrated(DatabaseQueue())
    try queue.insertBoard(board)
    try queue.insertPhoneFrame(t0, 100, keyframe: true)
    let good = try chunk("ghost", [watchSample(t0 + 1_000)])
    let payload = try TelemetryChunkCodec.encode([watchSample(t0 + 1_000)])
    let invalid = [
      "codec": ExternalChunk(boardId: board, minuteStartMs: t0, codecVersion: 2, payload: payload),
      "payload": ExternalChunk(boardId: board, minuteStartMs: t0, codecVersion: 1, payload: Data([0x7F])),
      "outside minute": ExternalChunk(boardId: board, minuteStartMs: t0 + minute, codecVersion: 1, payload: payload),
      "unaligned": ExternalChunk(boardId: board, minuteStartMs: t0 + 1, codecVersion: 1, payload: payload),
      "negative": ExternalChunk(boardId: board, minuteStartMs: -minute, codecVersion: 1, payload: try TelemetryChunkCodec.encode([watchSample(-1)])),
      "blank board": ExternalChunk(boardId: " ", minuteStartMs: t0, codecVersion: 1, payload: payload),
      "oversized": ExternalChunk(boardId: board, minuteStartMs: t0, codecVersion: 1, payload: Data(count: MAX_MERGED_CHUNK_BYTES + 1)),
      "long board": ExternalChunk(boardId: String(repeating: "b", count: 129), minuteStartMs: t0, codecVersion: 1, payload: payload),
    ]
    func rejects(_ chunks: [ExternalChunk], _ markers: [ExternalMarker] = []) throws -> Bool {
      if case .rejected = try queue.ingest(chunks, [], markers) { return true }
      return false
    }
    for (name, chunk) in invalid { try require(try rejects([good, chunk]), "rejects \(name)") }
    let long = String(repeating: "x", count: 129)
    let unsyncable = [
      gapMarker(-1),
      ExternalMarker(occurredAtMs: t0, elapsedRealtimeMs: -1, type: "gap", boardId: nil, message: nil, gapMs: nil),
      ExternalMarker(occurredAtMs: t0, elapsedRealtimeMs: 0, type: "gap", boardId: nil, message: nil, gapMs: -5),
      ExternalMarker(occurredAtMs: t0, elapsedRealtimeMs: 0, type: long, boardId: nil, message: nil, gapMs: nil),
      ExternalMarker(occurredAtMs: t0, elapsedRealtimeMs: 0, type: "gap", boardId: long, message: nil, gapMs: nil),
      ExternalMarker(
        occurredAtMs: t0, elapsedRealtimeMs: 0, type: "gap", boardId: nil, message: String(repeating: "m", count: MAX_MARKER_MESSAGE_LENGTH + 1),
        gapMs: nil),
    ]
    for marker in unsyncable { try require(try rejects([good], [marker]), "rejects \(marker)") }
    try queue.write { db in
      try sealTelemetryMinute(db, TelemetryMinuteKey(boardId: board, minuteStartMs: t0))
      try db.execute(sql: "UPDATE telemetry_chunks SET payload = x'7F'")
    }
    let local = try chunk(board, [watchSample(t0 + 2_000)])
    guard case .blocked = try queue.ingest([good, local]) else {
      throw ChunkFormatError(description: "the sender keeps good data for an unreadable local minute")
    }
    try require(try rejects([local, invalid["payload"]!]), "a bad incoming chunk is still the sender's fault")
    try require(try queue.rows("SELECT payload FROM telemetry_chunks").map { $0[0] as Data } == [Data([0x7F])], "and is never overwritten")
    try require(try queue.rows("SELECT 1 FROM boards WHERE id = 'ghost'").isEmpty, "no placeholder survives a rejected batch")
    try require(try queue.range() == nil, "a rejected batch leaves no range")
  }

  do {
    let queue = try migrated(DatabaseQueue())
    let limit = MinuteChunkBlob.maxSamples
    let full = try telemetryChunks.verified(
      TelemetryMinuteKey(boardId: nil, minuteStartMs: t0), [TelemetrySample](repeating: watchSample(t0 + 1), count: limit - 1))
    try queue.write { try telemetryChunks.write($0, boardKey: nil, minuteStartMs: t0, full) }
    guard case .blocked = try queue.ingest([chunk(nil, [watchSample(t0 + 2), watchSample(t0 + 3)])]) else {
      throw ChunkFormatError(description: "a minute over the sample limit must be blocked")
    }
    try require(try queue.rows("SELECT sample_count FROM telemetry_chunks").map { $0[0] as Int } == [limit - 1], "the stored minute is intact")
    try require(try queue.range() == nil, "an oversized merge leaves no range")
  }

  do {
    let queue = try migrated(DatabaseQueue())
    try require(try queue.ingest([chunk(nil, noisySamples(t0, 6_000))]) == .committed(changed: true), "half a large minute fits")
    let stored = try queue.chunkStates()
    guard case .blocked = try queue.ingest([chunk(nil, noisySamples(t0 + 1, 6_000))]) else {
      throw ChunkFormatError(description: "a minute over the byte limit must be blocked")
    }
    try require(try queue.chunkStates() == stored, "the stored half is intact")
  }

  do {
    let queue = try migrated(DatabaseQueue())
    let empty = ExternalChunk(boardId: "ghost", minuteStartMs: t0, codecVersion: 1, payload: try TelemetryChunkCodec.encode([]))
    try require(try queue.ingest([empty]) == .committed(changed: false), "an empty chunk is a no-op")
    try require(try queue.rows("SELECT 1 FROM boards").isEmpty, "an empty chunk mints no board")
    for _ in 0..<2 { _ = try queue.ingest([chunk(nil, [watchSample(t0)])], [chunk(nil, [watchFix(t0)])]) }
    try require(try queue.chunkStates().count == 2, "unowned minutes merge into one row per table")
  }

  do {
    let queue = try migrated(DatabaseQueue())
    let chunks = [try chunk(board, [watchSample(t0)])]
    try require(try queue.ingest(chunks, isRecording: { true }) == .deferred, "recording defers")
    var checks = 0
    try require(try queue.ingest(chunks, isRecording: { checks += 1; return checks > 1 }) == .deferred, "a recording that starts before the write wins")
    let arrival = try externalIngestEpoch(queue)
    try queue.write { try rotateExternalIngestEpoch($0) }
    try require(try queue.ingest(chunks, epoch: arrival) == .fenced, "a stale ticket aborts")
    try require(try queue.chunkStates().isEmpty && queue.rows("SELECT 1 FROM boards").isEmpty && queue.range() == nil, "nothing was written")
  }

  do {
    let queue = try migrated(DatabaseQueue())
    try queue.insertBoard(board)
    try queue.insertBoard("deleted", deletedAt: 5)
    let known = "SELECT * FROM boards WHERE id IN ('\(board)', 'deleted') ORDER BY id"
    let before = try queue.rows(known)
    _ = try queue.ingest([board, "deleted", "ghost"].map { try chunk($0, [watchSample(t0)]) }, [chunk("track-ghost", [watchFix(t0)])])
    try require(try queue.rows(known) == before, "known boards stay as they were")
    let ghosts = try queue.rows("SELECT * FROM boards WHERE id LIKE '%ghost'")
    try require(ghosts.count == 2 && ghosts.allSatisfy {
      ($0["deleted_at"] as Int64?) != nil && ($0["sync_seq"] as Int64) == 0 && ($0["updated_at"] as Int64) == 0
    }, "placeholders are not uploaded")
    try require(try queue.chunkStates().allSatisfy { ($0["sync_seq"] as Int64) > 0 }, "chunk triggers are active")
    try queue.insertBoard("next")
    try require((try queue.rows("SELECT sync_seq FROM boards WHERE id = 'next'")[0][0] as Int64) > 0, "board triggers are active again")
  }

  do {
    let queue = try migrated(DatabaseQueue())
    try queue.insertPhoneFrame(t0, 100, keyframe: true, owner: nil)
    try queue.write {
      try $0.execute(sql: "CREATE TRIGGER full_disk BEFORE INSERT ON telemetry_markers BEGIN SELECT RAISE(ABORT, 'full disk'); END")
    }
    var failed = false
    do { _ = try queue.ingest([chunk(nil, [watchSample(t0 + 1_000)])], [], [gapMarker(t0)]) } catch is DatabaseError { failed = true }
    try require(failed, "a storage failure never reads as a commit")
    try require(try queue.rows("SELECT 1 FROM telemetry_frames").count == 1, "the buffer is restored")
    try require(try queue.chunkStates().isEmpty && queue.range() == nil, "the merge and the range roll back together")
  }

  do {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("external-chunks-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }
    let path = directory.appendingPathComponent("test.db").path
    var queue = try migrated(DatabaseQueue(path: path))
    _ = try queue.ingest([chunk(nil, [watchSample(t0 + 5 * minute)])])
    let first = try queue.range()
    _ = try queue.ingest([], [chunk(nil, [watchFix(t0)])])
    try queue.close()
    queue = try DatabaseQueue(path: path)
    let range = try queue.range()
    try require(range?.fromMs == t0 && range?.toMs == t0 + 6 * minute && range?.token != first?.token, "ranges union and survive a reopen")
    try TelemetryMaintenancePersistence(writer: queue).clear(protectedRanges: [], nowMs: 10_000 * minute)
    try require(try queue.range() == nil, "Clear all drops the range")
  }
}

/// @parity /modules/vescape-core/persistence-jvm/src/test/kotlin/expo/modules/vescapecore/telemetry/RideSummariesRangeHostTest.kt
func runRideSummariesRangeContract() throws {
  let edge = 10 * hour
  let now = 1_000 * hour
  let job = RideSummariesJob()

  func scope(
    _ queue: DatabaseQueue, pullHeld: @escaping () -> Bool = { false }, isRecording: @escaping () -> Bool = { false },
    committed: @escaping () -> Void = {}, at: Int64? = nil, rangeRebuilt: @escaping ([RideSummariesWindow]) -> Void = { _ in }
  ) -> MaintenanceJobScope {
    MaintenanceJobScope(
      writer: { queue }, fence: fence, ticket: fence.ticket(), nowMs: { at ?? now }, committed: committed, rangeRebuilt: rangeRebuilt,
      pullHeld: pullHeld, isRecording: isRecording)
  }
  func run(_ scope: MaintenanceJobScope) throws -> MaintenanceJobOutcome {
    try require(try job.hasWork(scope, settings: [:]), "the job has work")
    try job.begin(scope, settings: [:])
    let outcome = try job.run(scope, settings: [:])
    if outcome == .completed { try job.complete(scope, settings: [:]) }
    return outcome
  }
  func minutes(from fromMs: Int64, to toMs: Int64, by stepMs: Int64 = minute) -> [Int64] { Array(stride(from: fromMs, to: toMs, by: Int64.Stride(stepMs))) }
  func isDeferred(_ outcome: MaintenanceJobOutcome) -> Bool {
    if case .deferred = outcome { return true }
    return false
  }
  func fingerprint(_ queue: DatabaseQueue) throws -> String? { try queue.read { try storedMaintenanceFingerprint($0, id: job.id) } }
  func phoneRide(_ queue: DatabaseQueue, _ fromMs: Int64, _ toMs: Int64, _ owner: String?, spin: Range<Int64> = 0..<0, latitudeE7: Int64 = 520_000_000) throws {
    try queue.write { db in
      for at in stride(from: fromMs, to: toMs, by: 500) {
        let spinning = spin.contains(at)
        try db.execute(sql: RecordingPersistenceSQL.insertFrame, arguments: RecordingPersistenceSQL.frameArguments(.init(
          capturedAtMs: at, elapsedRealtimeMs: at, boardId: owner, canId: nil, flags: (at - fromMs) % 20_000 == 0 ? 1 : 0,
          changedMask1: Int.max, changedMask2: 0, speedCentiKmh: spinning ? 5_000 : 3_000, batteryVoltageMv: 80_000,
          motorCurrentMa: spinning ? 1_000 : 20_000, batteryCurrentMa: 500, dutyPermille: 100, pitchCentiDeg: 0, rollCentiDeg: 0,
          balancePitchCentiDeg: 0, balanceCurrentMa: 0, erpm: 1_000, state: 1, switchState: 1, adc1Milli: 0, adc2Milli: 0,
          odometerCm: at, tempMosfetDeciC: 300, tempMotorDeciC: 300)))
      }
      for at in stride(from: fromMs, to: toMs, by: 7_000) {
        try insertRideTrackPoint(db, RideTrackPoint(
          boardId: owner, fixAtMs: at, latitudeE7: latitudeE7 + at / 1_000 % 10_000, longitudeE7: 210_000_000, accuracyCm: 500,
          gpsSpeedCentiMps: 500, bearingCentiDeg: nil, altitudeCm: nil))
      }
    }
  }
  func watchRide(_ queue: DatabaseQueue, _ minutes: [Int64]) throws {
    var telemetry: [ExternalChunk] = []
    var track: [ExternalChunk] = []
    for start in minutes {
      let sampleOffsets: [Int64] = Array(stride(from: 0, to: minute, by: 500))
      let fixOffsets: [Int64] = Array(stride(from: 0, to: minute, by: 1_000))
      telemetry.append(try chunk(board, sampleOffsets.map { watchSample(start + $0) }))
      track.append(try chunk(board, fixOffsets.map { watchFix(start + $0, 520_100_000 + $0 / 10) }))
    }
    let result = try queue.ingest(telemetry, track)
    try require(result == .committed(changed: true), "the watch ride commits")
  }
  func buckets(_ queue: DatabaseQueue) throws -> [Row] {
    try queue.rows("SELECT * FROM telemetry_minute_buckets ORDER BY bucket_start_ms, board_id")
  }
  func starts(_ queue: DatabaseQueue) throws -> [Int64] { try buckets(queue).map { $0["bucket_start_ms"] } }
  func excluded(_ queue: DatabaseQueue) throws -> Set<String> {
    Set(try queue.rows("SELECT * FROM metric_exclusion_ranges").flatMap { row in
      stride(from: row["start_ms"] as Int64, through: row["end_ms"], by: 500).map { "\(row["board_id"] as String? ?? "")|\($0)" }
    })
  }

  do {
    let queue = try migrated(DatabaseQueue())
    try phoneRide(queue, edge - 90 * minute, edge - 80 * minute, other)
    try phoneRide(queue, edge - 6 * minute, edge - 2 * minute, board, spin: (edge - 2 * minute - 3_000)..<(edge - 2 * minute))
    try phoneRide(queue, edge - 6 * minute, edge + 9 * minute, other, latitudeE7: 525_000_000)
    try phoneRide(queue, edge + 4 * minute, edge + 12 * minute, board, spin: (edge + 4 * minute)..<(edge + 5 * minute + 20_000))
    try phoneRide(queue, edge + 30 * hour, edge + 30 * hour + 3 * minute, board)
    try phoneRide(queue, edge + 30 * hour + minute, edge + 30 * hour + 3 * minute, other)
    try require(try run(scope(queue)) == .completed, "the first rebuild completes")
    let before = try buckets(queue)
    let published = try fingerprint(queue)
    let ingested = minutes(from: edge - 2 * minute, to: edge + 4 * minute)
    try watchRide(queue, ingested)
    try require(try run(scope(queue)) == .rangeCompleted, "a current history only needs the range")
    try require(try fingerprint(queue) == published && queue.range() == nil, "the fingerprint is untouched and the range is cleared")
    try require(try !job.hasWork(scope(queue), settings: [:]), "no work is left")
    let ranged = try buckets(queue)
    let rangedExclusions = try excluded(queue)
    try require(try rebuildRideSummaries(queue, nowMs: now) == .completed, "the full rebuild completes")
    try require(try buckets(queue) == ranged, "a full rebuild changes nothing, not even sync state")
    try require(try excluded(queue) == rangedExclusions, "exclusions match a full rebuild")
    let changed = Set(ranged.filter { !before.contains($0) }.map { $0["bucket_start_ms"] as Int64 })
    try require(changed.isSuperset(of: ingested), "every ingested minute is rebuilt")
    try require(changed.allSatisfy { (edge - 2 * minute...edge + 5 * minute).contains($0) }, "only the carry tail changes outside the range")
  }

  do {
    let queue = try migrated(DatabaseQueue())
    let endMs = edge - 10 * minute
    try phoneRide(queue, edge - 40 * minute, endMs, board, spin: (endMs - 3_000)..<endMs)
    try require(try run(scope(queue)) == .completed, "the first rebuild completes")
    try watchRide(queue, [edge, edge + minute])
    try require(try run(scope(queue)) == .rangeCompleted, "only the range is rebuilt after the gap")
    let ranged = try buckets(queue)
    let rangedExclusions = try excluded(queue)
    try require(try rebuildRideSummaries(queue, nowMs: now) == .completed, "the full rebuild completes")
    try require(try buckets(queue) == ranged && excluded(queue) == rangedExclusions, "a gap before the window rebuilds like a full rebuild")
    let (afterGap, withoutGap) = try queue.read {
      (try settledHistory($0, boardId: board, beforeMs: edge, firstAtMs: edge), try settledHistory($0, boardId: board, beforeMs: endMs, firstAtMs: endMs))
    }
    try require(afterGap.last?.capturedAtMs == endMs - 500, "the last state is kept")
    try require(afterGap.first!.capturedAtMs >= endMs - minute, "one anchor piece is enough after a gap")
    try require(withoutGap.first?.capturedAtMs == edge - 40 * minute, "a continuing ride is still read back to where it settles")
    try require(zip(withoutGap, withoutGap.dropFirst()).allSatisfy { $0.capturedAtMs < $1.capturedAtMs }, "the history is in order")
  }

  do {
    let queue = try migrated(DatabaseQueue())
    try phoneRide(queue, edge + 30 * minute, edge + 32 * minute, board)
    _ = try run(scope(queue))
    func distance() throws -> Int64 { try buckets(queue).first { $0["bucket_start_ms"] == edge + 30 * minute }!["gps_distance_cm"] }
    let alone = try distance()
    try watchRide(queue, [edge])
    _ = try run(scope(queue))
    try require(try distance() > alone, "the next ride's first fix continues from the watch's last fix")
  }

  do {
    let queue = try migrated(DatabaseQueue())
    try phoneRide(queue, edge, edge + minute, board)
    try phoneRide(queue, edge + 20 * minute, edge + 21 * minute, board)
    _ = try run(scope(queue))
    try queue.write { try $0.execute(sql: "UPDATE telemetry_minute_buckets SET max_abs_speed_centi_kmh = 9999 WHERE bucket_start_ms = ?", arguments: [edge]) }
    try watchRide(queue, [edge + 10 * minute])
    _ = try run(scope(queue))
    try require((try buckets(queue)[0]["max_abs_speed_centi_kmh"] as Int) == 9_999, "neighbours are untouched")
    try require(try starts(queue).count == 3, "every ride has its bucket")
  }

  do {
    let queue = try migrated(DatabaseQueue())
    try phoneRide(queue, edge - 50 * hour, edge - 50 * hour + minute, board)
    try phoneRide(queue, now - 3 * minute, now - 2 * minute, board)
    let held = scope(queue, pullHeld: { true })
    try require(try !job.hasWork(held, settings: [:]), "a held full rebuild is not runnable work")
    try watchRide(queue, [now - 2 * minute])
    try require(try run(held) == .rangeCompleted, "a just closed ride is not deferred by the split gap")
    try require(try starts(queue) == [now - 2 * minute], "only the range is rebuilt under a hold")
    try require(try fingerprint(queue) == nil, "the range publishes no fingerprint")
    try require(try !job.hasWork(held, settings: [:]) && job.hasWork(scope(queue), settings: [:]), "the full rebuild is still owed")
    try require(try run(scope(queue, at: now + hour)) == .completed, "the released full rebuild completes")
    try require(try fingerprint(queue) != nil, "the full rebuild publishes")
  }

  do {
    let queue = try migrated(DatabaseQueue())
    try phoneRide(queue, edge, edge + minute, board)
    try watchRide(queue, [edge + 50 * hour])
    var held = false
    try require(try run(scope(queue, pullHeld: { held }, committed: { held = true })) == .rangeCompleted, "a hold stops the full rebuild")
    try require(try fingerprint(queue) == nil && starts(queue) == [edge + 50 * hour], "only the range was rebuilt")
  }

  do {
    let queue = try migrated(DatabaseQueue())
    try watchRide(queue, minutes(from: edge, to: edge + 3 * hour, by: 30 * minute))
    let range = try queue.range()
    try require(isDeferred(try run(scope(queue, isRecording: { true }))), "recording defers the range")
    try require(try queue.range() == range && starts(queue).isEmpty, "a deferred range writes nothing")
    var recording = false
    var rebuilt: [[RideSummariesWindow]] = []
    var bucketsWhenRebuilt: Int?
    try require(isDeferred(try run(scope(
      queue, isRecording: { recording }, committed: { recording = true }, rangeRebuilt: { rebuilt.append($0) }))), "a recording interrupts the range")
    try require(try queue.range() == range, "an interrupted rebuild restarts from the durable range")
    try require(rebuilt.isEmpty, "an unfinished range reports nothing")
    var steps = 0
    var widening: Error?
    let outcome = try run(scope(queue, pullHeld: { true }, committed: {
      steps += 1
      if steps == 2 { do { try watchRide(queue, [edge + minute]) } catch { widening = error } }
    }, rangeRebuilt: {
      rebuilt.append($0)
      bucketsWhenRebuilt = try? starts(queue).count
    }))
    if let widening { throw widening }
    try require(outcome == .rangeCompleted, "the widened range completes")
    try require(try queue.range() == nil, "the widened range is cleared")
    try require(
      rebuilt.count == 1 && bucketsWhenRebuilt == 7 && rebuilt[0].map(\.fromMs).min() == edge
        && rebuilt[0].map(\.toMs).max() == edge + 2 * hour + 31 * minute, "the range reports once, after its last bucket")
    try require(try starts(queue).contains(edge + minute) && starts(queue).count == 7, "a minute ingested behind the cursor is rebuilt too")
  }

  do {
    let queue = try migrated(DatabaseQueue())
    try watchRide(queue, [edge])
    _ = try TelemetryMaintenancePersistence(writer: queue)
      .deleteRanges([TelemetryTimeRange(startMs: edge, endMs: edge + minute - 1)], boardId: board, allBoards: false)
    try require(try run(scope(queue, pullHeld: { true })) == .rangeCompleted, "a range without data completes")
    try require(try queue.range() == nil && starts(queue).isEmpty, "a range without data clears")
  }

  do {
    let queue = try migrated(DatabaseQueue())
    let weather = RideWeatherJob.shared
    func watermark() throws -> Int64? {
      parseWeatherBackfillWatermark(try queue.read { try storedMaintenanceFingerprint($0, id: weather.id) }, version: weather.version)
    }
    func ride(_ start: Int64) throws { try watchRide(queue, minutes(from: start, to: start + 90 * minute, by: 30 * minute)) }
    try ride(edge)
    _ = try run(scope(queue))
    try require(try watermark() == nil, "a missing watermark stays missing")
    try queue.write {
      try publishMaintenanceFingerprint(
        $0, id: weather.id, fingerprint: weatherBackfillWatermarkValue(version: weather.version, doneThroughMs: edge + 10 * hour), nowMs: now)
    }
    try ride(edge + 20 * hour)
    _ = try run(scope(queue))
    try require(try watermark() == edge + 10 * hour, "a later range never advances the watermark")
    try ride(edge + 3 * hour)
    var recording = false
    _ = try run(scope(queue, isRecording: { recording }, committed: { recording = true }))
    try require(try watermark() == edge + 10 * hour, "an unfinished range does not rewind")
    _ = try run(scope(queue))
    try require(try watermark() == edge + 3 * hour, "the committed range rewinds")
  }
}
