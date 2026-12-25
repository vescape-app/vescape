import Foundation
import GRDB
import VescapeCore

private let minute: Int64 = 60_000
private let farFutureMs: Int64 = 9_000_000_000_000
private let board = "6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f"
private let chunkWires = ["telemetryChunks", "rideTrackChunks"]
private let chunkTables = ["telemetryChunks": "telemetry_chunks", "rideTrackChunks": "ride_track_chunks"]
private let t0 = 100 * minute

private func int64(_ raw: Any?) -> Int64? { (raw as? NSNumber)?.int64Value }

/// @parity /modules/vescape-core/persistence-jvm/src/test/kotlin/expo/modules/vescapecore/sync/SyncChunkBaseHostTest.kt `ChunkBaseServer`
private final class ChunkBaseServer: SyncTransport, @unchecked Sendable {
  private final class Stored {
    let json: [String: Any]
    var seq: Int64
    var origin: String?
    init(_ json: [String: Any], _ seq: Int64, _ origin: String?) {
      self.json = json
      self.seq = seq
      self.origin = origin
    }
  }

  private var lastSeq: Int64 = 0
  private var chunks: [String: [String: Stored]] = ["telemetryChunks": [:], "rideTrackChunks": [:]]
  private var ranges: [Stored] = []
  private(set) var batches: [[String: Any]] = []
  private(set) var conflicts = 0
  var chunkBase: Bool
  var pageRows = 1_000
  var loseNextResponse = false
  var nextProbe: SyncResponse?
  var beforePull: () -> Void = {}

  init(chunkBase: Bool = true) { self.chunkBase = chunkBase }

  func uploadedChunks() -> Int { batches.reduce(0) { sum, batch in chunkWires.reduce(sum) { $0 + ((batch[$1] as? [Any])?.count ?? 0) } } }

  func payload(_ wire: String, _ minuteStartMs: Int64) -> Data? {
    (chunks[wire]?["\(board)@\(minuteStartMs)"]?.json["payload"] as? String).flatMap { Data(base64Encoded: $0) }
  }

  func put(_ wire: String, _ row: [String: Any]) { chunks[wire]?[key(row)] = Stored(row, nextSeq(), nil) }

  func putRange(_ startMs: Int64, _ endMs: Int64, _ deletedAt: Int64) {
    ranges.append(Stored(
      ["target": "telemetryRange", "boardId": board, "scope": "board", "startMs": startMs, "endMs": endMs, "deletedAt": deletedAt],
      nextSeq(), nil))
  }

  private func nextSeq() -> Int64 {
    lastSeq += 1
    return lastSeq
  }

  private func key(_ row: [String: Any]) -> String { "\(row["boardId"]!)@\(int64(row["minuteStartMs"])!)" }

  private func owns(_ range: [String: Any], _ row: [String: Any]) -> Bool {
    range["scope"] as? String == "all" || range["boardId"] as? String == row["boardId"] as? String
  }

  private func bounds(_ range: [String: Any]) -> (Int64, Int64) {
    (int64(range["startMs"])!, min(int64(range["endMs"])!, int64(range["deletedAt"])!))
  }

  private func covers(_ range: [String: Any], _ row: [String: Any]) -> Bool {
    owns(range, row) && bounds(range).0 <= int64(row["firstAtMs"])! && int64(row["lastAtMs"])! <= bounds(range).1
  }

  private func overlaps(_ range: [String: Any], _ row: [String: Any]) -> Bool {
    owns(range, row) && bounds(range).0 <= int64(row["lastAtMs"])! && int64(row["firstAtMs"])! <= bounds(range).1
  }

  func send(_ body: String, replicaId: String?) async -> SyncResponse {
    let batch = try! JSONSerialization.jsonObject(with: Data(body.utf8)) as! [String: Any]
    batches.append(batch)
    var reported: [String: Any] = [:]
    for wire in chunkWires {
      let rows = batch[wire] as? [[String: Any]] ?? []
      if !chunkBase && rows.contains(where: { $0["baseUpdatedAt"] != nil }) { return .invalid(status: 400, error: "invalid-request") }
      var conflicting: [[String: Any]] = []
      for row in rows where !ranges.contains(where: { covers($0.json, row) }) && !write(wire, row, replicaId) {
        conflicts += 1
        conflicting.append(["boardId": row["boardId"]!, "minuteStartMs": row["minuteStartMs"]!])
      }
      if !conflicting.isEmpty { reported[wire] = conflicting }
    }
    for action in batch["deleteActions"] as? [[String: Any]] ?? [] where action["target"] as? String == "telemetryRange" {
      let foreign = chunkWires.contains { wire in
        chunks[wire]!.values.contains { covers(action, $0.json) && ($0.origin == nil || $0.origin != replicaId) }
      }
      ranges.append(Stored(action, nextSeq(), foreign ? nil : replicaId))
      for wire in chunkWires { chunks[wire] = chunks[wire]!.filter { !covers(action, $0.value.json) } }
    }
    if loseNextResponse {
      loseNextResponse = false
      return .transient("lost")
    }
    var reply: [String: Any] = ["accepted": batch.mapValues { ($0 as! [Any]).count }]
    if chunkBase { reply["chunkBase"] = true }
    if !reported.isEmpty { reply["chunkConflicts"] = reported }
    return accepted(reply)
  }

  private func write(_ wire: String, _ row: [String: Any], _ replicaId: String?) -> Bool {
    let stored = chunks[wire]![key(row)]
    let storedAt = stored.flatMap { int64($0.json["updatedAt"]) }
    let updatedAt = int64(row["updatedAt"])!
    var served = row
    served.removeValue(forKey: "baseUpdatedAt")
    func insert() { chunks[wire]![key(row)] = Stored(served, nextSeq(), replicaId) }
    guard let rawBase = row["baseUpdatedAt"] else {
      if storedAt.map({ $0 < updatedAt }) ?? true { insert() }
      return true
    }
    let base = int64(rawBase)
    guard let stored else {
      let deleted = base == nil ? [] : ranges.filter { overlaps($0.json, row) }
      for range in deleted {
        range.seq = nextSeq()
        range.origin = nil
      }
      if deleted.isEmpty { insert() }
      return deleted.isEmpty
    }
    if storedAt == updatedAt && stored.json["payload"] as? String == row["payload"] as? String { return true }
    if storedAt == base {
      insert()
      return true
    }
    stored.seq = nextSeq()
    stored.origin = nil
    return false
  }

  func pull(tier: SyncTier, afterSeq: Int64, limit: Int, replicaId: String?) async -> SyncResponse {
    beforePull()
    if let probe = nextProbe {
      nextProbe = nil
      return probe
    }
    let all = chunkWires.flatMap { wire in chunks[wire]!.values.map { (wire, $0) } } + ranges.map { ("deleteActions", $0) }
    let waiting = tier != .rides ? [] : all
      .filter { $0.1.seq > afterSeq && ($0.1.origin == nil || $0.1.origin != replicaId) }
      .sorted { $0.1.seq < $1.1.seq }
    let served = waiting.prefix(min(limit, pageRows))
    var rows: [String: [[String: Any]]] = [:]
    for (wire, row) in served { rows[wire, default: []].append(row.json) }
    var page: [String: Any] = [
      "tier": tier.wire, "nextSeq": served.last?.1.seq ?? afterSeq, "hasMore": served.count < waiting.count, "rows": rows,
    ]
    if chunkBase { page["chunkBase"] = true }
    return accepted(page)
  }

  func deleteCopy(_ scope: SyncDeleteScope) async -> SyncResponse { .accepted("{}") }

  private func accepted(_ json: [String: Any]) -> SyncResponse {
    .accepted(String(decoding: try! JSONSerialization.data(withJSONObject: json), as: UTF8.self))
  }
}

/// @parity /modules/vescape-core/persistence-jvm/src/test/kotlin/expo/modules/vescapecore/sync/SyncChunkBaseHostTest.kt `ChunkBasePhone`
private final class ChunkBasePhone: SyncSource {
  let queue: DatabaseQueue
  let fence = DatabaseReplacementFence()
  let store: SyncStore
  private let applier: SyncPullApplier
  private(set) var engine: SyncEngine!
  var nowMs: Int64 = 1_000_000
  var beforeCommit: () throws -> Void = {}
  var heldTable: SyncTable?
  var riding = false
  var failures: [String] = []
  var mutated: Set<SyncTable> = []

  init(_ transport: any SyncTransport) throws {
    let queue = try DatabaseQueue()
    try VescapeDatabase.migrator.migrate(queue)
    self.queue = queue
    store = SyncStore(databaseProvider: { queue }, fence: fence)
    applier = SyncPullApplier(databaseProvider: { queue }, fence: fence)
    _ = try store.bindAccount(accountId: "acct", serverBaseUrl: "https://sync.example", nowMs: 1)
    try sql("INSERT INTO boards (id, name, created_at) VALUES ('\(board)', 'Board', 1)")
    engine = SyncEngine(
      source: self, transport: transport, environment: { [unowned self] in self.environment }, clock: { [unowned self] in self.nowMs })
  }

  private var environment: SyncEnvironment {
    SyncEnvironment(
      ridingSamples: riding, online: true, wifiOnly: false, onWifi: true, credentialReady: true, onlineBlocked: false, ridesSyncEnabled: true)
  }

  func generation() -> Int64 { 0 }
  func fenceTicket() -> Int64 { fence.ticket() }
  func binding() async throws -> SyncBinding? { try store.readBinding() }
  func pendingCount(tiers: Set<SyncTier>) async throws -> Int { try store.pendingCount(tiers) }
  func pending(rowCap: Int, tiers: Set<SyncTier>) async throws -> SyncPendingSnapshot {
    let snapshot = try store.readPending(rowCap: rowCap, tiers: tiers)
    return SyncPendingSnapshot(
      fenceTicket: snapshot.fenceTicket, tiers: snapshot.tiers, tables: snapshot.tables.filter { $0.table != heldTable },
      skippedAdvances: snapshot.skippedAdvances)
  }
  func commit(fenceTicket: Int64, tiers: Set<SyncTier>, push: SyncPushCommit) async throws -> Bool {
    try beforeCommit()
    return try store.commitPush(fenceTicket: fenceTicket, tiers: tiers, push: push)
  }
  func markChunkBaseUnsupported(fenceTicket: Int64) async throws -> Bool {
    try store.markChunkBaseUnsupported(fenceTicket: fenceTicket)
  }
  func pullCursor(tier: SyncTier) async throws -> Int64 { try store.readPullCursor(tier) }
  func applyPull(_ page: SyncPullPage, fenceTicket: Int64, binding: SyncBinding) async throws -> SyncPullResult {
    try applier.apply(page, fenceTicket: fenceTicket, binding: binding, nowMs: nowMs)
  }
  func recordPermanentFailure(reason: SyncPauseReason, detail: String) async { failures.append(detail) }

  @discardableResult
  func push() async -> SyncPass {
    var pass = SyncPass.idle
    for _ in 0..<50 {
      pass = await engine.runOnce()
      switch pass {
      case .retry, .sent(_, true, _): continue
      default: return pass
      }
    }
    return pass
  }

  func pull(pages: Int = 50) async throws {
    for tier in SyncPolicy.pullTiers(environment) {
      for _ in 0..<pages {
        guard case .pulled(let result, let hasMore) = await engine.pull(tier: tier) else {
          throw Failure(description: "pull stopped: \(failures)")
        }
        mutated.formUnion(result.mutatedTables)
        if !hasMore { break }
      }
    }
  }

  @discardableResult
  func sync() async throws -> Int {
    for round in 1...10 {
      await push()
      try await pull()
      if try store.pendingCount() == 0 { return round }
    }
    throw Failure(description: "sync does not settle: \(failures)")
  }

  func ingest(_ samples: [TelemetrySample], _ fixes: [RideTrackFix] = []) throws {
    let batch = ExternalChunkBatch(
      batchId: UUID().uuidString, telemetry: samples.isEmpty ? [] : [try chunk(board, samples)], rideTrack: fixes.isEmpty ? [] : [try chunk(board, fixes)])
    let result = try ingestExternalChunks(
      writer: { self.queue }, fence: fence, epoch: queue.write { try externalIngestEpoch($0) }, batch: batch, nowMs: nowMs, isRecording: { false })
    try require(result == .committed(changed: true), "watch minute ingests")
  }

  func trim(_ fromMs: Int64, _ toMs: Int64) throws {
    _ = try TelemetryMaintenancePersistence(writer: queue)
      .deleteRanges([TelemetryTimeRange(startMs: fromMs, endMs: toMs)], boardId: board, allBoards: false)
  }

  func sql(_ statement: String) throws { try queue.write { try $0.execute(sql: statement) } }
  func long(_ sql: String) throws -> Int64? { try queue.read { try Int64.fetchOne($0, sql: sql) } }

  func payload(_ table: String, _ minuteStartMs: Int64 = t0) throws -> Data? {
    try queue.read { try Data.fetchOne($0, sql: "SELECT payload FROM \(table) WHERE minute_start_ms = ?", arguments: [minuteStartMs]) }
  }

  func samples(_ minuteStartMs: Int64 = t0) throws -> [TelemetrySample] {
    try payload("telemetry_chunks", minuteStartMs).map { try TelemetryChunkCodec.decode($0) } ?? []
  }

  func times() throws -> [Int64] { try samples().map { $0.capturedAtMs - t0 } }

  func trackTimes() throws -> [Int64] {
    try (payload("ride_track_chunks").map { try RideTrackChunkCodec.decode($0) } ?? []).map { $0.fixAtMs - t0 }
  }

  func chunkBase() throws -> Int64? { try long("SELECT value FROM sync_sequences WHERE name = 'chunk_base'") }

  func dirtyChunks() throws -> Int64 {
    try SyncSchema.minuteChunkTables.reduce(0) { $0 + (try long("SELECT COUNT(*) FROM \($1) WHERE \(SyncSchema.dirtyChunkSql($1))") ?? -1) }
  }
}

private func samples(_ offsets: Int64..., speed: Int64 = 7_000) -> [TelemetrySample] { offsets.map { watchSample(t0 + $0, speed) } }

private func fixes(_ offsets: Int64...) -> [RideTrackFix] { offsets.map { watchFix(t0 + $0) } }

private func chunkRow(
  _ payload: Data, count: Int, first: Int64, last: Int64, updatedAt: Int64, codecVersion: Int = 1
) -> [String: Any] {
  [
    "boardId": board, "minuteStartMs": t0, "codecVersion": codecVersion, "sampleCount": count, "firstAtMs": first, "lastAtMs": last,
    "payload": payload.base64EncodedString(), "updatedAt": updatedAt,
  ]
}

private func blocking(_ work: @escaping () async throws -> Void) throws {
  let done = DispatchSemaphore(value: 0)
  nonisolated(unsafe) var failure: Error?
  nonisolated(unsafe) let work = work
  Task.detached {
    do { try await work() } catch { failure = error }
    done.signal()
  }
  done.wait()
  if let failure { throw failure }
}

private func withPhones(
  chunkBase: Bool = true, _ body: (ChunkBaseServer, ChunkBasePhone, ChunkBasePhone) async throws -> Void
) async throws {
  let server = ChunkBaseServer(chunkBase: chunkBase)
  let a = try ChunkBasePhone(server), b = try ChunkBasePhone(server)
  try await a.sync()
  try await b.sync()
  try await body(server, a, b)
}

private func requireConverged(
  _ server: ChunkBaseServer, _ phones: [ChunkBasePhone], minutes: [Int64] = [t0], _ name: String
) async throws {
  for _ in 0..<2 { for phone in phones { try await phone.sync() } }
  let uploaded = server.uploadedChunks(), conflicts = server.conflicts
  for _ in 0..<2 { for phone in phones { try await phone.sync() } }
  try require(server.uploadedChunks() == uploaded && server.conflicts == conflicts, "\(name): further syncs upload no chunk")
  for phone in phones {
    try require(phone.failures.isEmpty, "\(name): \(phone.failures)")
    try require(try phone.dirtyChunks() == 0, "\(name): every chunk is clean")
    for minuteStartMs in minutes {
      for (wire, table) in chunkTables {
        try require(try phone.payload(table, minuteStartMs) == server.payload(wire, minuteStartMs), "\(name): \(table) equals the server")
      }
    }
  }
}

/// @parity /modules/vescape-core/persistence-jvm/src/test/kotlin/expo/modules/vescapecore/sync/SyncChunkBaseHostTest.kt `SyncChunkBaseHostTest`
func runSyncChunkBaseContract() throws {
  try requireChunkBaseMigration()
  try blocking {
    try await requireBothHalvesKept()
    try await requireDeletesStayDeleted()
    try await requireRangesOutliveThePull()
    try await requireServerOrderBeatsTheClock()
    try await requireRequestRaces()
    try await requireMergeLimits()
    try await requireBufferedRowsJoinPulledMinutes()
    try await requireFlagRules()
    try await requireRollbackProbeRules()
    try await requireChunksWaitForTheFlag()
  }
}

private func requireBothHalvesKept() async throws {
  try await withPhones { server, a, b in
    try a.ingest(samples(1_000, 2_000), fixes(1_000, 10_000))
    try await a.sync()
    try b.ingest(samples(2_000, 40_000, speed: 1), fixes(20_000, 30_000))
    let rounds = try await b.sync()
    try require(rounds <= 2, "case 1: one drain settles the conflict")
    try require(server.conflicts == 2, "case 1: both chunks conflict once")
    try require(try b.times() == [1_000, 2_000, 40_000], "case 1: the server half is kept")
    try require(try b.samples().map { $0.values[0] } == [7_000, 7_000, 1], "case 1: the pulled sample wins on equal times")
    try require(try b.trackTimes() == [1_000, 10_000, 20_000, 30_000], "case 1: both track halves are kept")
    try require(b.mutated.isSuperset(of: [.telemetryChunks, .rideTrackChunks]), "case 1: the merge reports its tables")
    try await requireConverged(server, [a, b], "case 1")
    try require(try a.times() == [1_000, 2_000, 40_000], "case 1: the other phone receives the merge")
  }

  try await withPhones { server, a, b in
    try a.ingest(samples(1_000), fixes(1_000))
    try await a.sync()
    try await b.sync()
    try b.ingest(samples(40_000), fixes(40_000))
    try a.ingest(samples(20_000), fixes(20_000))
    try await a.sync()
    try await b.pull()
    try require(try b.times() == [1_000, 20_000, 40_000], "case 2: a pull merges before any push")
    try require(try b.trackTimes() == [1_000, 20_000, 40_000], "case 2: the track merges too")
    try await b.sync()
    try require(server.conflicts == 0, "case 2: the merged row carries the pulled base")
    try await requireConverged(server, [a, b], "case 2")
    try require(try a.times() == [1_000, 20_000, 40_000], "case 2: the other phone receives the merge")
  }
}

private func requireDeletesStayDeleted() async throws {
  try await withPhones { server, a, b in
    try a.ingest(samples(1_000, 20_000, 50_000), fixes(1_000, 20_000, 50_000))
    try await a.sync()
    try await b.sync()
    try a.ingest(samples(30_000), fixes(30_000))
    try await a.sync()
    try b.trim(t0 + 15_000, t0 + 35_000)
    try await b.sync()
    try require(try b.times() == [1_000, 50_000], "a local trim survives a pulled newer minute")
    try await requireConverged(server, [a, b], "local trim")
    try require(try a.times() == [1_000, 50_000] && a.trackTimes() == [1_000, 50_000], "the trim reaches the other phone")
    try require(try b.long("SELECT COUNT(*) FROM sync_actions") == 0, "known ranges are pruned when nothing is dirty")
  }

  try await withPhones { server, a, b in
    try a.ingest(samples(1_000, 20_000, 50_000), fixes(1_000, 20_000, 50_000))
    try await a.sync()
    try await b.sync()
    try b.ingest(samples(25_000, 55_000), fixes(25_000, 55_000))
    try a.trim(t0 + 15_000, t0 + 35_000)
    try await a.sync()
    try await b.sync()
    try require(try b.times() == [1_000, 50_000, 55_000], "a pulled trim applies to the local watch half")
    try await requireConverged(server, [a, b], "pulled trim")
    try require(try a.times() == [1_000, 50_000, 55_000], "the rest of the watch half arrives")
  }

  for rangeFirst in [true, false] {
    try await withPhones { server, a, b in
      try a.ingest(samples(1_000, 20_000, 50_000), fixes(1_000, 20_000, 50_000))
      try await a.sync()
      try await b.sync()
      try b.ingest(samples(25_000, 55_000), fixes(25_000, 55_000))
      server.pageRows = 1
      try a.trim(t0 + 15_000, t0 + 35_000)
      if rangeFirst { server.putRange(t0 + 15_000, t0 + 35_000, farFutureMs) }
      try await a.sync()
      try await b.sync()
      try require(try b.times() == [1_000, 50_000, 55_000], "a range and its chunk on different pages")
      try await requireConverged(server, [a, b], "split pages")
    }
  }

  try await withPhones { server, a, b in
    try a.ingest(samples(1_000, 20_000), fixes(1_000, 20_000))
    try await a.sync()
    try await b.sync()
    try b.ingest(samples(10_000, 55_000), fixes(10_000, 55_000))
    try a.trim(t0, t0 + 30_000)
    try await a.sync()
    try require(server.payload("telemetryChunks", t0) == nil, "the server deleted the whole minute")
    try await b.sync()
    try require(try b.times() == [55_000], "only the uncovered part of a deleted minute stays")
    try await requireConverged(server, [a, b], "deleted minute")
    try require(try a.times() == [55_000] && a.trackTimes() == [55_000], "the uncovered part reaches the other phone")
  }

  try await withPhones { server, a, b in
    try a.ingest(samples(10_000, 20_000), fixes(10_000, 20_000))
    try await a.sync()
    try await b.sync()
    try b.ingest(samples(5_000, 55_000), fixes(1_000, 55_000))
    try a.trim(t0 + 8_000, t0 + 30_000)
    try await a.sync()
    try await b.sync()
    try require(try b.times() == [5_000, 55_000], "a local half that spans the range of a deleted minute stays")
    try await requireConverged(server, [a, b], "spanning half")
    try require(try a.times() == [5_000, 55_000] && a.trackTimes() == [1_000, 55_000], "and is inserted again")
  }

  try await withPhones { server, a, b in
    try b.ingest(samples(55_000))
    server.putRange(t0 + 15_000, t0 + 35_000, farFutureMs)
    let untrimmed = try TelemetryChunkCodec.encode(samples(1_000, 20_000, 50_000))
    server.put("telemetryChunks", chunkRow(untrimmed, count: 3, first: t0 + 1_000, last: t0 + 50_000, updatedAt: 77))
    server.pageRows = 1
    try await b.pull()
    try require(try b.times() == [1_000, 50_000, 55_000], "a range from an earlier page filters an untrimmed chunk")
    try await requireConverged(server, [b, a], "range from an earlier page")
  }

  try await withPhones { server, a, b in
    try a.ingest(samples(1_000, 20_000), fixes(1_000, 20_000))
    try await a.sync()
    try await b.sync()
    try b.ingest(samples(10_000), fixes(10_000))
    try a.trim(t0, t0 + minute)
    try await a.sync()
    try await b.sync()
    try await requireConverged(server, [a, b], "wholly deleted minute")
    for phone in [a, b] { try require(try phone.times().isEmpty && phone.trackTimes().isEmpty, "a wholly deleted minute stays deleted") }
  }

  try await withPhones { server, a, b in
    try a.ingest(samples(1_000, 20_000), fixes(1_000, 20_000))
    try await a.sync()
    try await b.sync()
    try b.ingest(samples(40_000), fixes(40_000))
    try b.sql("""
      INSERT INTO favorites (id, board_id, name, start_ms, end_ms, created_at, updated_at, sample_count, gps_point_count, distance_cm,
        moving_duration_ms, max_speed_centi_kmh, avg_speed_centi_kmh, battery_used_wh_milli)
      VALUES ('fav', '\(board)', 'kept', \(t0 + 1), \(t0 + 30_000), 1, 1, 1, 0, 0, 0, 0, 0, 0)
      """)
    server.putRange(t0 + 10_000, t0 + 50_000, farFutureMs)
    try await b.pull()
    try require(try b.times() == [1_000, 20_000, 40_000], "a Favorite stays protected from known ranges")
  }

  try await withPhones { server, a, b in
    try a.ingest(samples(1_000, 20_000, 50_000))
    try await a.sync()
    try await b.sync()
    try a.ingest(samples(55_000))
    try await a.sync()
    try b.trim(t0 + 15_000, t0 + 30_000)
    await b.push()
    try require(try b.dirtyChunks() == 1, "the conflicting chunk is still dirty")
    try require(try b.long("SELECT COUNT(*) FROM sync_actions") == 1, "so the uploaded range is kept")
    try require(try b.store.pendingCount() == 0, "a kept range is not pending")
    try await b.sync()
    try require(try b.long("SELECT COUNT(*) FROM sync_actions") == 0, "the range goes with the last dirty chunk")
    try require(server.batches.filter { $0["deleteActions"] != nil }.count == 1, "a kept range uploads once")
    try await requireConverged(server, [a, b], "kept range")
    try require(try a.times() == [1_000, 50_000, 55_000], "the trim and the newer half both survive")
  }
}

private func requireRangesOutliveThePull() async throws {
  try await withPhones { server, _, b in
    server.putRange(t0 + 15_000, t0 + 35_000, farFutureMs)
    let untrimmed = try TelemetryChunkCodec.encode(samples(1_000, 20_000, 50_000))
    server.put("telemetryChunks", chunkRow(untrimmed, count: 3, first: t0 + 1_000, last: t0 + 50_000, updatedAt: 77))
    server.pageRows = 1
    try await b.pull(pages: 1)
    try b.sql("INSERT INTO telemetry_markers (occurred_at_ms, elapsed_realtime_ms, type) VALUES (1, 1, 'gap')")
    await b.push()
    try require(server.batches.last?["telemetryMarkers"] != nil, "another rides row was committed during the pull")
    try require(try b.long("SELECT COUNT(*) FROM sync_actions") == 1, "an unfinished rides pull keeps the range")
    try await b.pull()
    try require(try b.times() == [1_000, 50_000], "a clean minute on a later page is trimmed")
    try await requireConverged(server, [b], "range without a dirty chunk")
    try require(try b.long("SELECT COUNT(*) FROM sync_actions") == 0, "the finished pull drops the range")
  }

  for held in [nil, SyncTable.deleteActions, SyncTable.telemetryChunks] {
    try await withPhones { server, a, b in
      try a.ingest(samples(5_000, 15_000))
      try await a.sync()
      try await b.sync()
      try a.ingest(samples(20_000))
      try await a.sync()
      try b.ingest(samples(55_000))
      try b.trim(t0, t0 + 30_000)
      b.heldTable = held
      _ = await b.engine.runOnce()
      b.heldTable = nil
      await b.push()
      try await b.sync()
      try await requireConverged(server, [a, b], "own range, held \(String(describing: held))")
      for phone in [a, b] { try require(try phone.times() == [55_000], "the kept part arrives and nothing deleted returns") }
      try require(try b.long("SELECT COUNT(*) FROM sync_actions") == 0, "the own range is dropped at the end")
    }
  }

  try await withPhones { server, a, b in
    try a.ingest(samples(5_000, 15_000))
    try await a.sync()
    try await b.sync()
    try a.ingest(samples(20_000))
    try await a.sync()
    try b.ingest(samples(55_000))
    await b.push()
    try require(server.conflicts == 1, "the older base is refused")
    try a.ingest(samples(25_000))
    try await a.sync()
    try b.trim(t0, t0 + 30_000)
    await b.push()
    try await b.sync()
    try await requireConverged(server, [a, b], "own range over another phone's newer version")
    for phone in [a, b] { try require(try phone.times() == [55_000], "the kept part arrives and nothing deleted returns") }
  }

  try await withPhones { server, a, b in
    let c = try ChunkBasePhone(server)
    try await c.sync()
    try a.ingest(samples(1_000), fixes(1_000))
    try b.ingest(samples(20_000), fixes(20_000))
    try c.ingest(samples(40_000), fixes(40_000))
    for phone in [a, b, c] { await phone.push() }
    try await requireConverged(server, [a, b, c], "three phones")
    for phone in [a, b, c] {
      try require(try phone.times() == [1_000, 20_000, 40_000] && phone.trackTimes() == [1_000, 20_000, 40_000], "three parts of a minute converge")
    }
  }
}

private func requireServerOrderBeatsTheClock() async throws {
  try await withPhones { server, a, _ in
    func put(_ offsets: Int64..., updatedAt: Int64) throws {
      let payload = try TelemetryChunkCodec.encode(offsets.map { watchSample(t0 + $0) })
      server.put(
        "telemetryChunks",
        chunkRow(payload, count: offsets.count, first: t0 + offsets.first!, last: t0 + offsets.last!, updatedAt: updatedAt))
    }
    try put(1_000, 20_000, updatedAt: 900)
    try await a.pull()
    try put(1_000, 55_000, updatedAt: 500)
    try await a.pull()
    try require(try a.times() == [1_000, 55_000], "a clean minute takes the server version whatever its clock")
    try await requireConverged(server, [a], "older clock")

    try put(58_000, updatedAt: 400)
    server.putRange(t0, t0 + 56_000, farFutureMs)
    try await a.pull()
    try require(try a.times() == [58_000], "the page's range deletes only the old version")
    try await requireConverged(server, [a], "older clock with its range")

    try a.sql("""
      UPDATE sync_sequences SET value = 1 WHERE name = 'pull_active';
      UPDATE telemetry_chunks SET base_updated_at = NULL;
      UPDATE sync_sequences SET value = 0 WHERE name = 'pull_active';
      """)
    try put(59_000, updatedAt: 300)
    try await a.pull()
    try require(try a.times() == [58_000], "without a base the newest clock still wins")
  }
}

private func requireRequestRaces() async throws {
  try await withPhones { server, a, b in
    try a.ingest(samples(1_000), fixes(1_000))
    server.loseNextResponse = true
    guard case .waiting = await a.push() else { throw Failure(description: "a lost response backs off") }
    a.nowMs += SyncPolicy.backoffMaxMs
    try await a.sync()
    try require(server.conflicts == 0, "the same upload twice is a retry")
    try await requireConverged(server, [a, b], "lost response")

    try a.ingest(samples(2_000), fixes(20_000))
    server.loseNextResponse = true
    await a.push()
    try a.ingest(samples(3_000), fixes(40_000))
    a.nowMs += SyncPolicy.backoffMaxMs
    try await a.sync()
    try require(server.conflicts == 2, "an edit after a lost response conflicts with the phone's own version")
    try await requireConverged(server, [a, b], "edited after a lost response")
    try require(try b.times() == [1_000, 2_000, 3_000] && b.trackTimes() == [1_000, 20_000, 40_000], "nothing is lost")
  }

  try await withPhones { server, a, b in
    try a.ingest(samples(1_000))
    a.beforeCommit = { [unowned a] in
      a.beforeCommit = {}
      try a.ingest(samples(2_000))
    }
    await a.push()
    try require(try a.times() == [1_000, 2_000], "the edit during the request is kept")
    try await requireConverged(server, [a, b], "edit during the request")
    try require(try b.times() == [1_000, 2_000], "the edit during the request uploads")

    try a.ingest(samples(3_000))
    a.beforeCommit = { [unowned a] in
      a.beforeCommit = {}
      try a.sql("DELETE FROM telemetry_chunks")
      try a.ingest(samples(50_000))
    }
    _ = await a.engine.runOnce()
    try require(try a.long("SELECT base_updated_at FROM telemetry_chunks") == nil, "a recreated row keeps its own base")
    try require(try a.dirtyChunks() == 1, "a recreated row stays dirty")
    try await requireConverged(server, [a, b], "recreated row")

    try a.ingest(samples(4_000))
    a.beforeCommit = { [unowned a] in
      a.beforeCommit = {}
      try a.sql("UPDATE telemetry_chunks SET base_updated_at = 5")
    }
    _ = await a.engine.runOnce()
    try require(try a.long("SELECT base_updated_at FROM telemetry_chunks") == 5, "only the uploaded base is replaced")
  }

  try await withPhones { server, a, b in
    try a.ingest(samples(1_000), fixes(1_000))
    try await a.sync()
    server.pageRows = 1
    try b.ingest(samples(40_000), fixes(40_000))
    try await b.pull(pages: 1)
    try require(try b.long("SELECT has_more FROM sync_pull_cursors WHERE tier = 'rides'") == 1, "the rides pull is unfinished")
    let uploaded = server.uploadedChunks()
    await b.push()
    try require(server.uploadedChunks() == uploaded, "chunks wait for the rest of the pull")
    try require(try b.store.pendingCount() > 0, "held chunks still count as pending")
    try await b.sync()
    try require(server.conflicts == 0, "a finished pull leaves nothing to conflict")
    try await requireConverged(server, [a, b], "held chunks")
  }
}

private func requireMergeLimits() async throws {
  let tooManySamples = (samples(59_000), (0..<MinuteChunkBlob.maxSamples).map { watchSample(t0 + Int64($0 / 2)) })
  for (local, pulled) in [tooManySamples, (noisySamples(t0 + 1, 6_000), noisySamples(t0, 6_000))] {
    try await withPhones { server, a, _ in
      try a.ingest(local)
      let localPayload = try a.payload("telemetry_chunks")!, pulledPayload = try TelemetryChunkCodec.encode(pulled)
      try require(max(localPayload.count, pulledPayload.count) < MAX_MERGED_CHUNK_BYTES, "each half fits alone")
      server.put(
        "telemetryChunks",
        chunkRow(pulledPayload, count: pulled.count, first: pulled.first!.capturedAtMs, last: pulled.last!.capturedAtMs, updatedAt: 77))
      try await a.sync()
      try require(a.failures.isEmpty, "an over-limit merge does not pause sync")
      try require(try a.payload("telemetry_chunks") == localPayload, "the phone keeps its half")
      try require(server.payload("telemetryChunks", t0) == pulledPayload, "the server keeps the other half")
      let uploaded = server.uploadedChunks()
      try await a.sync()
      try require(server.uploadedChunks() == uploaded, "nothing retries on its own")
      try a.ingest([watchSample(t0 + minute)])
      try await a.sync()
      try require(server.payload("telemetryChunks", t0 + minute) != nil, "later minutes still sync")
    }
  }

  try await withPhones { server, a, _ in
    try a.ingest(samples(1_000))
    server.put("telemetryChunks", chunkRow(Data([9]), count: 1, first: t0, last: t0, updatedAt: 5, codecVersion: 2))
    try await a.pull()
    try require(try a.times() == [1_000], "a newer local chunk stays over an unknown codec")
    try require(try a.long("SELECT base_updated_at FROM telemetry_chunks") == 5, "and uploads over the pulled base")
    try require(try a.long("SELECT COUNT(*) FROM telemetry_chunks WHERE sync_seq > 0") == 1, "and stays pending")
    server.put("telemetryChunks", chunkRow(Data([9]), count: 1, first: t0, last: t0, updatedAt: farFutureMs, codecVersion: 2))
    try await a.pull()
    try require(try a.long("SELECT codec_version FROM telemetry_chunks") == 2, "a newer unknown codec wins")
    try require(try a.dirtyChunks() == 0, "and is clean")
  }

  try await withPhones { server, a, _ in
    try a.ingest(samples(2_000))
    let pulled = try TelemetryChunkCodec.encode(samples(1_000, 2_000))
    server.put("telemetryChunks", chunkRow(pulled, count: 2, first: t0 + 1_000, last: t0 + 2_000, updatedAt: 77))
    try await a.pull()
    try require(try a.payload("telemetry_chunks") == pulled, "a pull equal to the merge is stored verbatim")
    try require(try a.long("SELECT updated_at FROM telemetry_chunks") == 77, "with the pulled updated_at")
    try require(try a.dirtyChunks() == 0 && a.store.pendingCount() == 0, "and is clean")
    server.putRange(t0 + 5_000, t0 + 6_000, farFutureMs)
    a.mutated = []
    try await a.pull()
    try require(a.mutated.isEmpty, "an empty range invalidates nothing")
  }
}

private func requireBufferedRowsJoinPulledMinutes() async throws {
  try await withPhones { server, a, b in
    try a.ingest(samples(30_000), fixes(1_000, 30_000))
    try await a.sync()
    let allColumns = (1 << TELEMETRY_CHUNK_VALUE_COLUMNS) - 1
    for (atMs, keyframe) in [(t0 + 10_000, true), (t0 + 40_000, false), (t0 + minute + 1_000, false), (t0 + 2 * minute, true)] {
      try b.sql("""
        INSERT INTO telemetry_frames (captured_at_ms, elapsed_realtime_ms, board_id, flags, changed_mask_1, changed_mask_2, speed_centi_kmh,
          battery_voltage_mv) VALUES (\(atMs), \(atMs), '\(board)', \(keyframe ? 1 : 0), \(keyframe ? allColumns : 1), 0, 300,
          \(keyframe ? "80000" : "NULL"))
        """)
    }
    for atMs in [t0 + 15_000, t0 + 45_000] {
      try b.sql("""
        INSERT INTO ride_track_points (board_key, fix_at_ms, latitude_e7, longitude_e7, accuracy_cm)
        SELECT key, \(atMs), 1, 1, 500 FROM boards WHERE id = '\(board)'
        """)
    }
    try await b.pull()
    try require(try b.times() == [10_000, 30_000, 40_000], "buffered frames join the pulled minute")
    try require(try b.samples(t0 + minute).map { $0.values[1] } == [80_000], "the next minute's delta kept its keyframe's voltage")
    try require(try b.long("SELECT COUNT(*) FROM telemetry_frames") == 1, "the next keyframe stays buffered")
    _ = try await b.queue.write { try packRideTrackMinute($0, TelemetryMinuteKey(boardId: board, minuteStartMs: t0)) }
    try await b.sync()
    try await requireConverged(server, [a, b], minutes: [t0, t0 + minute], "buffered rows")
    try require(Set(try a.trackTimes()).isSuperset(of: [1_000, 30_000, 45_000]), "buffered points join the pulled minute")
  }
}

private struct LyingServer: SyncTransport {
  func send(_ body: String, replicaId: String?) async -> SyncResponse {
    let batch = try! JSONSerialization.jsonObject(with: Data(body.utf8)) as! [String: [Any]]
    let counts = batch.map { "\"\($0.key)\":\($0.value.count)" }.joined(separator: ",")
    return .accepted(
      "{\"accepted\":{\(counts)},\"chunkConflicts\":{\"telemetryChunks\":[{\"boardId\":\"\(board)\",\"minuteStartMs\":0}]}}")
  }
  func pull(tier: SyncTier, afterSeq: Int64, limit: Int, replicaId: String?) async -> SyncResponse { .transient("no pull") }
  func deleteCopy(_ scope: SyncDeleteScope) async -> SyncResponse { .transient("no delete") }
}

private func requireFlagRules() async throws {
  try await withPhones(chunkBase: false) { server, a, b in
    try a.ingest(samples(1_000), fixes(1_000))
    try await a.sync()
    try await b.sync()
    try require(try b.times() == [1_000], "without the flag a pull still replaces the minute")
    try a.ingest(samples(2_000), fixes(20_000))
    try await a.sync()
    try require(try a.chunkBase() == 0, "an old server is known to be old")
    try require(try a.store.pendingCount() == 0 && a.failures.isEmpty, "without the flag sync behaves as before")
    let sendsBase = server.batches.contains { batch in
      chunkWires.contains { ((batch[$0] as? [[String: Any]]) ?? []).contains { $0["baseUpdatedAt"] != nil } }
    }
    try require(!sendsBase, "without the flag no base is sent")
    server.chunkBase = true
    try b.ingest(samples(40_000), fixes(40_000))
    try await b.sync()
    try await a.sync()
    try await b.sync()
    try await requireConverged(server, [a, b], "flag turned on later")
    try require(try a.times() == [1_000, 2_000, 40_000] && b.trackTimes() == [1_000, 20_000, 40_000], "turning the flag on loses nothing")
  }

  try await withPhones { server, a, _ in
    server.chunkBase = false
    try a.ingest(samples(1_000), fixes(1_000))
    try await a.sync()
    try require(a.failures.isEmpty, "a server rollback does not pause sync")
    try require(try a.chunkBase() == 0, "a server rollback is remembered")
    try require(try a.payload("telemetry_chunks") == server.payload("telemetryChunks", t0), "the batch uploads without bases")
  }

  let server = ChunkBaseServer()
  let phone = try ChunkBasePhone(server)
  try phone.ingest(samples(1_000), fixes(1_000))
  try require(try phone.chunkBase() == nil, "nothing is known about the server yet")
  _ = await phone.engine.runOnce()
  try require(server.batches.count == 1 && server.uploadedChunks() == 0, "chunks wait until the server is known")
  try require(try phone.store.pendingCount() == 2, "waiting chunks count as pending")
  await phone.push()
  let second = (server.batches.last?["telemetryChunks"] as? [[String: Any]])?.first
  try require(second?["baseUpdatedAt"] is NSNull, "an unknown server version is sent as null")
  try await phone.sync()
  try require(try phone.chunkBase() == 1, "the flag is remembered")
  _ = try phone.store.bindAccount(accountId: "other", serverBaseUrl: "https://sync.example", nowMs: 2)
  try require(try phone.chunkBase() == nil, "an account switch forgets the flag")
  for table in SyncSchema.minuteChunkTables {
    try require(
      try phone.long("SELECT COUNT(*) FROM \(table) WHERE base_updated_at IS NOT NULL OR sync_seq != 0") == 0,
      "an account switch clears \(table)")
  }
  try require(try phone.store.pendingCount() == 0, "the old account's minutes stay on the phone")

  try await withPhones { _, a, _ in
    try a.ingest(samples(1_000), fixes(1_000))
    try await a.sync()
    try require(try a.dirtyChunks() == 0, "synced chunks are clean")
    try a.store.prepareServerCopyDelete(.rides, nowMs: 2)
    try require(try a.dirtyChunks() == 2, "upload again makes every minute dirty")
    try require(try a.long("SELECT COUNT(*) FROM telemetry_chunks WHERE base_updated_at IS NOT NULL") == 0, "upload again clears the base")
  }

  let lied = try ChunkBasePhone(LyingServer())
  let pass = await lied.engine.runOnce()
  try require(pass == .paused(.protocol), "a conflict that was not uploaded pauses sync")
  try require(lied.failures == ["acceptedMismatch"], "as an accepted mismatch")
}

private func requireRollbackProbeRules() async throws {
  let probes: [(SyncResponse, String?)] = [
    (.transient("http 503"), nil), (.rateLimited(retryAfterMs: 40_000), nil), (.unauthorized(finalAfterDeletion: false), "pull:401"),
    (.invalid(status: 404, error: "gone"), "400:invalid-request"),
  ]
  for (probe, failure) in probes {
    try await withPhones { server, a, _ in
      server.chunkBase = false
      try a.ingest(samples(1_000), fixes(1_000))
      server.nextProbe = probe
      let pass = await a.push()
      try require(a.failures == [failure].compactMap { $0 }, "\(probe): \(a.failures)")
      try require(try a.chunkBase() == 1, "\(probe) says nothing about bases")
      if failure != nil { return }
      guard case .waiting = pass else { throw Failure(description: "\(probe) backs off") }
      a.nowMs += SyncPolicy.backoffMaxMs
      try await a.sync()
      try require(a.failures.isEmpty, "\(probe) does not pause sync")
      try require(try a.payload("telemetry_chunks") == server.payload("telemetryChunks", t0), "\(probe): the batch uploads later")
    }
  }

  try await withPhones { server, a, _ in
    server.chunkBase = false
    try a.ingest(samples(1_000))
    server.nextProbe = .accepted(#"{"tier":"core","nextSeq":0,"hasMore":false,"rows":{},"chunkBase":true}"#)
    let pass = await a.push()
    try require(pass == .paused(.protocol) && a.failures == ["400:invalid-request"], "a server with bases keeps its rejection")
  }

  try await withPhones { server, a, _ in
    server.chunkBase = false
    try a.ingest(samples(1_000))
    server.beforePull = { a.fence.fence {} }
    let pass = await a.push()
    try require(pass == .idle && a.failures.isEmpty, "a replaced database drops the probe")
    try require(try a.chunkBase() == 1, "and stores nothing")
  }
}

private func requireChunksWaitForTheFlag() async throws {
  for riding in [false, true] {
    try await withPhones { server, a, b in
      try a.ingest(samples(1_000), fixes(1_000))
      try await a.sync()
      try require(try a.dirtyChunks() == 0, "the other phone has nothing left to merge back")
      try b.sql(SyncSchema.forgetChunkBaseSql)
      try b.ingest(samples(40_000), fixes(40_000))
      let uploaded = server.uploadedChunks()
      await b.push()
      try require(server.uploadedChunks() == uploaded, "chunks wait for an unknown server")
      b.riding = riding
      try await b.sync()
      try require(server.uploadedChunks() > uploaded, "a core pull is enough to learn the flag")
      try await a.sync()
      try require(try a.times() == (riding ? [1_000] : [1_000, 40_000]), "a clean phone keeps its half, riding \(riding)")
      b.riding = false
      try await requireConverged(server, [b, a], "unknown flag")
      for phone in [a, b] {
        try require(try phone.times() == [1_000, 40_000] && phone.trackTimes() == [1_000, 40_000], "both halves are kept")
      }
    }
  }
}

private func requireChunkBaseMigration() throws {
  for bound in [true, false] {
    let queue = try DatabaseQueue()
    try VescapeDatabase.migrator.migrate(queue, upTo: "v62_sync_pull_readable")
    try queue.write { db in
      if bound {
        try db.execute(sql: "INSERT INTO sync_binding (id, account_id, server_base_url, bound_at) VALUES (1, 'acct', 'https://sync', 5)")
      }
      try db.execute(sql: "INSERT INTO boards (key, id, name, created_at) VALUES (1, 'board-a', 'A', 1)")
      try db.execute(sql: "INSERT INTO sync_pull_cursors (tier, after_seq) VALUES ('rides', 42)")
      try SyncSchema.setPullActive(db, 1)
      try db.execute(sql: "INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('global', 50)")
      for table in SyncSchema.minuteChunkTables {
        try db.execute(sql: "INSERT INTO sync_cursors (table_name, uploaded_seq) VALUES ('\(table)', 20)")
        for (index, row) in [("1", 0), ("1", 20), ("1", 21), ("NULL", 10)].enumerated() {
          let minuteStartMs = Int64(index + 1) * minute
          try db.execute(sql: """
            INSERT INTO \(table) (board_key, minute_start_ms, codec_version, sample_count, first_at_ms, last_at_ms, payload, sync_seq, updated_at)
            VALUES (\(row.0), \(minuteStartMs), 1, 1, \(minuteStartMs), \(minuteStartMs), x'01', \(row.1), \((index + 1) * 100))
            """)
        }
      }
      try SyncSchema.setPullActive(db, 0)
    }
    try VescapeDatabase.migrator.migrate(queue)
    try queue.read { db in
      for table in SyncSchema.minuteChunkTables {
        let states = try String.fetchOne(db, sql: """
          SELECT group_concat(COALESCE(base_updated_at, '-') || ':' || sync_seq || ':' || updated_at, ' ')
          FROM (SELECT * FROM \(table) ORDER BY minute_start_ms)
          """)
        let expected = bound ? "100:0:100 200:20:200 -:21:300 -:10:400" : "-:0:100 -:0:200 -:21:300 -:0:400"
        try require(states == expected, "v63 \(table) bound=\(bound): \(states ?? "")")
      }
      try require(try Int64.fetchOne(db, sql: "SELECT value FROM sync_sequences WHERE name = 'global'") == 50, "v63 keeps the sequence")
      try require(try Int64.fetchOne(db, sql: "SELECT value FROM sync_sequences WHERE name = 'pull_active'") == 0, "v63 restores triggers")
      let cursor = try Row.fetchOne(db, sql: "SELECT after_seq, has_more FROM sync_pull_cursors WHERE tier = 'rides'")!
      try require(cursor[0] as Int64 == 42 && cursor[1] as Int64 == 0, "v63 keeps the pull cursor")
    }
  }
}
