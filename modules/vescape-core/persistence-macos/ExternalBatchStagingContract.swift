import Foundation
import GRDB
import VescapeCore

private let minute: Int64 = 60_000
private let t0 = 100 * minute
private let now = 10_000 * minute
private let homeE7: Int64 = 520_000_000
private let awayE7: Int64 = 530_000_000

private func samples(_ times: [Int64]) throws -> [StandaloneMinuteChunk] {
  try Dictionary(grouping: times, by: telemetryMinuteStart).map { start, group in
    StandaloneMinuteChunk(
      minuteStartMs: start, codecVersion: TelemetryChunkCodec.version, payload: try TelemetryChunkCodec.encode(group.map { watchSample($0) }))
  }
}

private func fixes(_ fixes: [RideTrackFix]) throws -> [StandaloneMinuteChunk] {
  try Dictionary(grouping: fixes) { telemetryMinuteStart($0.fixAtMs) }.map { start, group in
    StandaloneMinuteChunk(minuteStartMs: start, codecVersion: RideTrackChunkCodec.version, payload: try RideTrackChunkCodec.encode(group))
  }
}

private func batch(
  _ id: String, _ atMs: Int64 = t0, offsetMs: Int64 = 0, telemetry: [StandaloneMinuteChunk]? = nil, track: [StandaloneMinuteChunk] = [],
  markers: [StandaloneRideMarker] = []
) throws -> StandaloneRideBatch {
  StandaloneRideBatch(
    batchId: id, boardId: "board-a", clockOffsetMs: offsetMs, telemetryChunks: try telemetry ?? samples([atMs]), rideTrackChunks: track,
    markers: markers)
}

private struct Ack: Equatable {
  let id: String
  let status: BatchAckStatus
}

private final class Harness {
  let root = FileManager.default.temporaryDirectory.appendingPathComponent("external-batches-\(UUID().uuidString)")
  var blocked = false
  var changedBoards: [String] = []
  var changes: Int { changedBoards.count }
  var afterChange: () throws -> Void = {}
  let fence = DatabaseReplacementFence()
  var failures: [String] = []
  var queue: DatabaseQueue
  var staging: ExternalBatchStaging!
  var databaseURL: URL { root.appendingPathComponent("test.db") }
  var stagedURL: URL { root.appendingPathComponent("staged") }

  init() throws {
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    queue = try DatabaseQueue(path: root.appendingPathComponent("test.db").path)
    try VescapeDatabase.migrator.migrate(queue)
    staging = makeStaging()
  }

  private func makeStaging() -> ExternalBatchStaging {
    ExternalBatchStaging(
      directory: { self.stagedURL }, writer: { self.queue }, fence: fence, isBlocked: { self.blocked }, liveFaultId: { _ in nil },
      nowMs: { now }, reportFailure: { operation, _ in self.failures.append(operation) }, onChanged: { boardId in
        self.changedBoards.append(boardId)
        do { try self.afterChange() } catch { self.failures.append("after_change: \(error)") }
      })
  }

  func restart(_ whileClosed: () throws -> Void = {}) throws {
    try queue.close()
    try whileClosed()
    queue = try DatabaseQueue(path: databaseURL.path)
    staging = makeStaging()
  }

  func close() throws {
    staging = nil
    try queue.close()
    try FileManager.default.removeItem(at: root)
  }

  func epoch() throws -> String { try externalIngestEpoch(queue) }

  func receive(_ batch: StandaloneRideBatch) throws -> BatchAck { try staging.receive(epoch: epoch(), batch: batch) }

  func drain() throws -> [Ack] {
    var acks: [Ack] = []
    try staging.drain { acks.append(Ack(id: $0.batchId, status: $0.status)) }
    return acks
  }

  func sql(_ statement: String) throws { try queue.write { try $0.execute(sql: statement) } }

  func clearAll(protecting ranges: [TelemetryTimeRange] = []) throws {
    try TelemetryMaintenancePersistence(writer: queue).clear(protectedRanges: ranges, nowMs: now)
  }

  func protect(_ latitudeE7: Int64, enabled: Bool = true) throws {
    try PrivacyZonePersistence(writer: queue).save(PersistedPlace(
      id: "zone-\(latitudeE7)", preset: "custom", name: "Zone", icon: "home", centerLatitudeE7: latitudeE7, centerLongitudeE7: 210_000_000,
      privacyZoneEnabled: enabled, privacyRadiusMeters: 200, createdAt: 1, updatedAt: 1))
  }

  func storedSamples() throws -> [Int64] {
    try queue.read { db in
      try Data.fetchAll(db, sql: "SELECT payload FROM telemetry_chunks").flatMap { try TelemetryChunkCodec.decode($0) }.map(\.capturedAtMs)
    }.sorted()
  }

  func storedFixes() throws -> [RideTrackFix] {
    try queue.read { db in
      try Data.fetchAll(db, sql: "SELECT payload FROM ride_track_chunks").flatMap { try RideTrackChunkCodec.decode($0) }
    }.sorted { $0.fixAtMs < $1.fixAtMs }
  }

  func hasLedgerRow(_ id: String) throws -> Bool {
    try queue.read { try Bool.fetchOne($0, sql: "SELECT EXISTS(SELECT 1 FROM external_ingest_batches WHERE batch_id = ?)", arguments: [id]) == true }
  }

  func stagedFiles() throws -> [URL] {
    try FileManager.default.subpathsOfDirectory(atPath: root.path).filter { $0.hasPrefix("staged/") && $0.hasSuffix(".json") }
      .map { root.appendingPathComponent($0) }
  }
}

private func requireFenceIsFree(_ fence: DatabaseReplacementFence) throws {
  let entered = DispatchSemaphore(value: 0)
  DispatchQueue.global().async { fence.writeCurrent { _ = entered.signal() } }
  try require(entered.wait(timeout: .now() + 10) == .success, "callbacks run outside the fence")
}

private func batchesWithExtraTime(_ id: String, _ atMs: Int64, offsetMs: Int64) -> [StandaloneRideBatch] {
  func occurrence(_ occurredAtMs: Int64 = t0, _ lastObservedAtMs: Int64 = t0, _ clearedAtMs: Int64? = nil) -> VescFaultOccurrence {
    VescFaultOccurrence(
      id: "fault", boardId: "board-a", code: 1, occurredAtMs: occurredAtMs, lastObservedAtMs: lastObservedAtMs, clearedAtMs: clearedAtMs,
      dismissed: false)
  }
  func capture(_ startedAtMs: Int64, _ openedAtMs: Int64) -> StandaloneFaultCapture {
    StandaloneFaultCapture(
      capture: VescFaultCapture(occurrenceId: "fault", boardId: "board-a", startedAtMs: startedAtMs, openedAtMs: openedAtMs, sampleCount: 0),
      samples: [])
  }
  func warning(_ firstMs: Int64, _ lastMs: Int64) -> StandaloneBoardWarning {
    StandaloneBoardWarning(kind: "kind", severity: .warn, firstDetectedAtMs: firstMs, lastDetectedAtMs: lastMs, payloadJson: "{}")
  }
  func ride(
    _ index: Int, occurrences: [VescFaultOccurrence] = [], captures: [StandaloneFaultCapture] = [], warnings: [StandaloneBoardWarning] = [],
    battery: StandaloneLastBattery? = nil, odometer: StandaloneLastOdometer? = nil
  ) -> StandaloneRideBatch {
    StandaloneRideBatch(
      batchId: "\(id)-\(index)", boardId: "board-a", clockOffsetMs: offsetMs, faultOccurrences: occurrences, faultCaptures: captures,
      boardWarnings: warnings, lastBattery: battery, lastOdometer: odometer)
  }
  return [
    ride(0, occurrences: [occurrence(atMs)]), ride(1, occurrences: [occurrence(t0, atMs)]), ride(2, occurrences: [occurrence(t0, t0, atMs)]),
    ride(3, captures: [capture(atMs, t0)]), ride(4, captures: [capture(t0, atMs)]),
    ride(5, warnings: [warning(atMs, t0)]), ride(6, warnings: [warning(t0, atMs)]),
    ride(7, battery: StandaloneLastBattery(percent: 50, at: atMs)), ride(8, odometer: StandaloneLastOdometer(meters: 1, at: atMs)),
  ]
}

private func scenario(_ body: (Harness) throws -> Void) throws {
  let harness = try Harness()
  try body(harness)
  try harness.close()
}

/// @parity /modules/vescape-core/persistence-jvm/src/test/kotlin/expo/modules/vescapecore/telemetry/ExternalBatchStagingHostTest.kt
func runExternalBatchStagingContract() throws {
  try scenario { harness in
    try require(try harness.receive(batch("a")) == BatchAck(batchId: "a", status: .committed), "a new batch commits")
    try harness.restart()
    try require(try harness.receive(batch("a", t0 + minute)).status == .committed, "the ledger answers after a restart")
    try require(try harness.storedSamples() == [t0] && harness.changes == 1, "a repeated id merges nothing")
  }

  try scenario { harness in
    try harness.protect(homeE7)
    try harness.protect(awayE7, enabled: false)
    let offsetMs: Int64 = 45_000
    let hiddenMs = t0 + 100_000
    let keptMs = [hiddenMs - 15_001, hiddenMs + 11_000, hiddenMs + 40_000]
    let droppedMs = [hiddenMs - 15_000, hiddenMs, hiddenMs + 10_000]
    let ride = try batch(
      "a", offsetMs: offsetMs, telemetry: samples((keptMs + droppedMs).sorted().map { $0 - offsetMs }),
      track: fixes([watchFix(hiddenMs - offsetMs, homeE7), watchFix(hiddenMs + 20_000 - offsetMs, awayE7)]))
    try require(try harness.receive(ride).status == .committed, "the filtered batch commits")
    try require(try harness.storedSamples() == keptMs, "samples matched to an in-zone fix are dropped")
    try require(try harness.storedFixes() == [watchFix(hiddenMs + 20_000, awayE7)], "in-zone fixes are dropped")
    let minutes = try harness.queue.read { try Int64.fetchAll($0, sql: "SELECT minute_start_ms FROM telemetry_chunks ORDER BY 1") }
    try require(minutes == [t0 + minute, t0 + 2 * minute], "shifted samples regroup into phone minutes")
  }

  try scenario { harness in
    let all = (0..<12).map { watchFix(t0 + Int64($0) * 1_000) }
    for (id, count) in [("a", 5), ("b", 12)] {
      try require(try harness.receive(batch(id, telemetry: [], track: fixes(Array(all.prefix(count))))).status == .committed, "\(id) commits")
    }
    try require(try harness.storedFixes() == all, "a growing minute keeps fixes within five seconds of repeated ones")
  }

  try scenario { harness in
    try harness.protect(homeE7)
    harness.blocked = true
    let ride = try batch(
      "a", offsetMs: 1_000, telemetry: samples([t0, t0 + 30_000]), track: fixes([watchFix(t0, homeE7)]),
      markers: [StandaloneRideMarker(occurredAtMs: t0, elapsedRealtimeMs: 1, type: "recording_stop")])
    for _ in 0..<2 { try require(try harness.receive(ride) == BatchAck(batchId: "a", status: .staged), "recording stages") }
    let files = try harness.stagedFiles()
    try require(files.count == 1, "a repeated batch is staged once")
    let onDisk = try StandaloneRideBatchCodec.decode(Data(contentsOf: files[0]))
    try require(onDisk.rideTrackChunks.isEmpty, "no in-zone fix reaches the disk")
    let stagedMs = try onDisk.telemetryChunks.flatMap { try TelemetryChunkCodec.decode($0.payload) }.map(\.capturedAtMs)
    try require(stagedMs == [t0 + 31_000], "no matched sample reaches the disk")

    try harness.restart()
    try require(try harness.drain().isEmpty && harness.storedSamples().isEmpty, "a drain waits for the recording")
    harness.blocked = false
    try require(try harness.drain() == [Ack(id: "a", status: .committed)], "the staged batch commits after a restart")
    try require(try harness.storedSamples() == [t0 + 31_000], "the staged samples are stored")
    let markers = try harness.queue.read { try Int64.fetchAll($0, sql: "SELECT occurred_at_ms FROM telemetry_markers") }
    try require(markers == [t0 + 1_000], "the staged marker is stored")
    try require(try harness.stagedFiles().isEmpty && harness.drain().isEmpty, "a drained batch leaves the disk")
    try require(try harness.receive(ride).status == .committed && harness.changes == 1, "a resend of a drained batch is a no-op")
  }

  try scenario { harness in
    for (id, protected) in [("plain", []), ("favorites", [TelemetryTimeRange(startMs: 1, endMs: 2)])] {
      harness.blocked = true
      let arrival = try harness.epoch()
      try require(try harness.receive(batch(id)).status == .staged, "\(id) stages")
      try harness.clearAll(protecting: protected)
      try require(try harness.staging.receive(epoch: arrival, batch: batch("\(id)-late")).status == .fenced, "a transfer from before the wipe is fenced")
      try harness.restart()
      harness.blocked = false
      try require(try harness.drain() == [Ack(id: id, status: .fenced)], "a drain after a crash fences \(id)")
      try require(try harness.stagedFiles().isEmpty, "fenced files are deleted")
      for resent in [id, "\(id)-late"] { try require(try harness.receive(batch(resent)).status == .fenced, "\(resent) stays fenced") }
      try require(try harness.storedSamples().isEmpty, "cleared rides stay cleared")
    }
    try require(try harness.receive(batch("next")).status == .committed, "later batches are accepted")
  }

  try scenario { harness in
    _ = try harness.receive(batch("a"))
    try harness.clearAll()
    try require(try harness.receive(batch("a")).status == .committed, "a committed batch stays committed after Clear all")
    try require(try harness.storedSamples().isEmpty, "and is not stored again")
  }

  try scenario { harness in
    _ = try harness.epoch()
    let backup = harness.root.appendingPathComponent("backup.db")
    try harness.restart { try FileManager.default.copyItem(at: harness.databaseURL, to: backup) }
    harness.blocked = true
    try require(try harness.receive(batch("a")).status == .staged, "a batch stages after the backup")
    try harness.restart {
      try FileManager.default.removeItem(at: harness.databaseURL)
      try FileManager.default.copyItem(at: backup, to: harness.databaseURL)
      try VescapeDatabase.openRestoredDatabase(at: harness.databaseURL, schemaVersion: VESCAPE_DATABASE_VERSION).close()
    }
    harness.blocked = false
    try require(try harness.drain() == [Ack(id: "a", status: .fenced)], "a restored backup of the same database fences staged batches")
    try require(try harness.storedSamples().isEmpty, "nothing is stored after the restore")
  }

  try scenario { harness in
    try harness.sql("CREATE TRIGGER full_disk BEFORE INSERT ON telemetry_chunks BEGIN SELECT RAISE(ABORT, 'full disk'); END")
    try require(try harness.receive(batch("a")).status == .staged, "a storage failure stages")
    try require(harness.failures == ["external_batch_ingest"], "and is reported")
    try require(try !harness.hasLedgerRow("a"), "the ledger rolls back with the merge")
    try harness.sql("DROP TRIGGER full_disk")
    try require(try harness.drain() == [Ack(id: "a", status: .committed)], "the batch commits once storage recovers")
    try require(try harness.storedSamples() == [t0], "with its samples")
  }

  try scenario { harness in
    harness.blocked = true
    _ = try harness.receive(batch("a"))
    _ = try harness.receive(batch("b", t0 + minute))
    harness.blocked = false
    var acks: [BatchAck] = []
    harness.afterChange = {
      try requireFenceIsFree(harness.fence)
      acks += try harness.fence.fence {
        try harness.clearAll()
        return try harness.staging.discardFenced()
      }
    }
    try harness.staging.drain { ack in
      do { try requireFenceIsFree(harness.fence) } catch { harness.failures.append("on_ack: \(error)") }
      acks.append(ack)
    }
    try require(harness.failures.isEmpty, "callbacks run outside the fence: \(harness.failures)")
    try require(acks.map(\.batchId).sorted() == ["a", "b"], "Clear all during a drain acks each batch once")
    try require(acks.filter { $0.status == .committed }.count == 1 && acks.filter { $0.status == .fenced }.count == 1, "one of each")
    try require(try harness.changes == 1 && harness.stagedFiles().isEmpty && harness.storedSamples().isEmpty, "cleared rides stay cleared")
  }

  try scenario { harness in
    try FileManager.default.createDirectory(at: harness.stagedURL, withIntermediateDirectories: true)
    let stray = harness.stagedURL.appendingPathComponent("stray")
    try Data("x".utf8).write(to: stray)
    try require(try harness.drain().isEmpty, "a stray file does not stop a drain")
    try require(!FileManager.default.fileExists(atPath: stray.path), "a stray file is removed")
    harness.blocked = true
    _ = try harness.receive(batch("a"))
    try Data("x".utf8).write(to: stray)
    harness.blocked = false
    try require(try harness.drain() == [Ack(id: "a", status: .committed)], "the staged batch commits next to a stray file")
    try require(harness.failures.isEmpty, "nothing is reported")
  }

  try scenario { harness in
    try harness.protect(homeE7)
    let stale = try harness.epoch()
    try harness.clearAll()
    let ticket = try harness.epoch()
    let ride = try batch("a", telemetry: samples([t0, t0 + minute]), track: fixes([watchFix(t0, homeE7)]))
    var configuration = Configuration()
    configuration.allowsUnsafeTransactions = true
    let otherWriter = try DatabaseQueue(path: harness.databaseURL.path, configuration: configuration)
    try otherWriter.inDatabase { try $0.execute(sql: "BEGIN IMMEDIATE") }
    try require(try harness.epoch() == ticket, "a ticket needs no write")
    try require(try harness.staging.receive(epoch: ticket, batch: ride).status == .staged, "a database that only reads still stages")
    try require(harness.failures == ["external_batch_ingest"], "only the merge failure is reported")
    let files = try harness.stagedFiles()
    let onDisk = try StandaloneRideBatchCodec.decode(Data(contentsOf: files[0]))
    try require(files.count == 1 && onDisk.rideTrackChunks.isEmpty, "no in-zone fix reaches the disk")
    try require(try harness.staging.receive(epoch: stale, batch: batch("stale")).status == .fenced, "a stale batch is fenced")
    try require(try harness.stagedFiles().count == 1, "a stale batch is never staged")
    try otherWriter.inDatabase { try $0.execute(sql: "ROLLBACK") }
    try otherWriter.close()
    try require(try harness.drain() == [Ack(id: "a", status: .committed)], "the batch commits once writes work")
    try require(try harness.storedSamples() == [t0 + minute], "without the hidden sample")
  }

  try scenario { harness in
    let ticket = try harness.epoch()
    try harness.sql("ALTER TABLE places RENAME TO unreadable_places")
    var failure: Error?
    do { _ = try harness.staging.receive(epoch: ticket, batch: batch("a")) } catch { failure = error }
    try require(failure is DatabaseError, "unreadable Privacy Zones refuse the batch")
    try require(try harness.stagedFiles().isEmpty, "an unfiltered batch is never staged")
  }

  try scenario { harness in
    let invalid = [" ", "", String(repeating: "b", count: MAX_SYNC_KEY_LENGTH + 1)].map { StandaloneRideBatch(batchId: "board", boardId: $0) }
      + batchesWithExtraTime("before", -1, offsetMs: 1) + batchesWithExtraTime("early", 0, offsetMs: -1)
      + batchesWithExtraTime("late", MAX_SYNC_WIRE_MS, offsetMs: 1)
    for batch in invalid { try require(try harness.receive(batch).status == .rejected, "rejects \(batch)") }
    for batch in batchesWithExtraTime("first", 1, offsetMs: -1) + batchesWithExtraTime("last", MAX_SYNC_WIRE_MS - 1, offsetMs: 1) {
      try require(try harness.receive(batch).status == .committed, "accepts \(batch)")
    }
  }

  try scenario { harness in
    harness.blocked = true
    let good = try samples([t0])[0]
    let invalid = [
      try batch(" "),
      try batch("codec", telemetry: [StandaloneMinuteChunk(minuteStartMs: t0, codecVersion: 2, payload: good.payload)]),
      try batch("payload", offsetMs: 5, telemetry: [StandaloneMinuteChunk(minuteStartMs: t0, codecVersion: 1, payload: Data([0x7F]))]),
      try batch("offset", offsetMs: Int64.min),
      try batch("early", offsetMs: -2 * t0),
      try batch("marker", offsetMs: 1, markers: [StandaloneRideMarker(occurredAtMs: Int64.max, elapsedRealtimeMs: 0, type: "gap")]),
    ]
    for batch in invalid {
      let ack = try harness.receive(batch)
      try require(ack.status == .rejected && ack.reason != nil, "rejects \(batch.batchId)")
    }
    try require(try harness.stagedFiles().isEmpty, "a rejected batch is never staged")
    harness.blocked = false

    _ = try harness.receive(batch("stored"))
    try harness.sql("UPDATE telemetry_chunks SET payload = x'7F'")
    let refused = try harness.receive(batch("late", t0 + 1))
    try require(refused.status == .blocked && refused.reason != nil, "an unreadable local minute blocks")
    try require(try !harness.hasLedgerRow("late"), "a blocked batch is not in the ledger")

    harness.blocked = true
    try require(try harness.receive(batch("late", t0 + 1)).status == .staged, "a blocked batch can be staged")
    harness.blocked = false
    for _ in 0..<2 { try require(try harness.drain() == [Ack(id: "late", status: .blocked)], "a drain reports the block") }
    try require(try harness.stagedFiles().count == 1, "a blocked batch stays staged")
  }
}
