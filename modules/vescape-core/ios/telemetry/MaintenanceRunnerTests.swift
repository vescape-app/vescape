import GRDB
import XCTest
@testable import VescapeCore
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/telemetry/MaintenanceRunnerTest.kt `MaintenanceRunnerTest`
final class MaintenanceRunnerTests: XCTestCase {
  private let runner = MaintenanceRunner.shared
  private let startMs: Int64 = 1_700_000_040_000

  override class func setUp() {
    super.setUp()
    do {
      let directory = FileManager.default.temporaryDirectory.appendingPathComponent("maintenance-runner-\(UUID().uuidString)")
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      let pool = try DatabasePool(path: directory.appendingPathComponent("vescape.db").path)
      try VescapeDatabase.migrator.migrate(pool)
      VescapeDatabase.useForTesting(pool)
      RecordingStorageFailure.resetForTesting()
    } catch {
      XCTFail("Could not open an isolated database: \(error)")
    }
  }

  override func tearDown() {
    ExternalChunkIngest.onAck = nil
    SyncCoordinator.shared.setRidingSamples(false)
  }

  private func status() -> String? {
    (runner.snapshot()["jobs"] as? [[String: Any?]])?.first { $0["id"] as? String == RideSummariesJob.jobId }?["status"] as? String
  }

  private func until(_ what: String, _ condition: () throws -> Bool) throws {
    let deadline = Date().addingTimeInterval(20)
    while try !condition() {
      guard Date() < deadline else {
        XCTFail("Timed out waiting for \(what), status \(status() ?? "nil")")
        throw CancellationError()
      }
      Thread.sleep(forTimeInterval: 0.02)
    }
  }

  private func pendingRange() throws -> RideSummariesDirtyRange? {
    try VescapeDatabase.requirePool().read { try pendingRideSummariesRange($0) }
  }

  private func fingerprint() throws -> String? {
    try VescapeDatabase.requirePool().read { try storedMaintenanceFingerprint($0, id: RideSummariesJob.jobId) }
  }

  private func bucketStarts() throws -> [Int64] {
    try VescapeDatabase.requirePool().read {
      try Int64.fetchAll($0, sql: "SELECT bucket_start_ms FROM telemetry_minute_buckets ORDER BY bucket_start_ms")
    }
  }

  private func ingest(_ minuteStartMs: Int64) throws -> BatchAckStatus {
    let samples = (0..<60).map {
      TelemetrySample(capturedAtMs: minuteStartMs + Int64($0) * 1_000, elapsedRealtimeMs: 0, canId: nil,
                      flags: Int32(TELEMETRY_FLAG_KEYFRAME), values: Array(repeating: 1_000, count: TELEMETRY_CHUNK_VALUE_COLUMNS))
    }
    let chunk = StandaloneMinuteChunk(
      minuteStartMs: minuteStartMs, codecVersion: TelemetryChunkCodec.version, payload: try TelemetryChunkCodec.encode(samples))
    let batch = StandaloneRideBatch(batchId: "batch-\(minuteStartMs)", boardId: "watch-board", telemetryChunks: [chunk])
    return try ExternalChunkIngest.ingest(ticket: ExternalChunkIngest.transferTicket(), batch: batch).status
  }

  func testClearAllAcksFencedBatchesAfterReleasingTheFence() throws {
    let minuteStartMs = startMs + 1_200_000
    SyncCoordinator.shared.setRidingSamples(true)
    XCTAssertEqual(try ingest(minuteStartMs), .staged)
    var acks: [BatchAck] = []
    ExternalChunkIngest.onAck = { ack in
      let entered = DispatchSemaphore(value: 0)
      DispatchQueue.global().async { DatabaseReplacementFence.process.writeCurrent { _ = entered.signal() } }
      XCTAssertEqual(entered.wait(timeout: .now() + 10), .success)
      acks.append(ack)
    }
    try TelemetryRepository.shared.clearAll()
    XCTAssertEqual(acks, [BatchAck(batchId: "batch-\(minuteStartMs)", status: .fenced)])
  }

  func testAnIngestedRangeBypassesThePullHoldAndWaitsForTheRecordingToEnd() throws {
    runner.start(launchDelay: 0)
    runner.trigger("test")
    try until("the launch pass") { try status() == "done" && fingerprint() != nil }

    try runner.invalidateRideSummaries()
    runner.trigger("test")
    try until("the hold") { status() == "pending" }
    XCTAssertEqual(try ingest(startMs), .committed)
    try until("the range rebuild") { try pendingRange() == nil }
    try until("the job to settle") { runner.snapshot()["running"] as? Bool == false }
    XCTAssertEqual(try bucketStarts(), [startMs])
    XCTAssertEqual(status(), "pending", "the held full rebuild is still owed")
    XCTAssertNil(try fingerprint())

    runner.onSyncDrained()
    try until("the full rebuild") { status() == "done" }
    XCTAssertNotNil(try fingerprint())

    SyncCoordinator.shared.setRidingSamples(true)
    XCTAssertEqual(try ingest(startMs + 600_000), .staged)
    try VescapeDatabase.requirePool().write {
      try widenRideSummariesRange($0, fromMs: startMs, toMs: startMs + 60_000, nowMs: startMs)
    }
    runner.trigger("test")
    try until("the recording to defer the range") { status() == "pending" }
    XCTAssertNotNil(try pendingRange())
    SyncCoordinator.shared.setRidingSamples(false)
    runner.onRecordingEnded()
    ExternalChunkIngest.requestDrain()
    try until("the staged batch and its range") { try bucketStarts() == [startMs, startMs + 600_000] }
    try until("the range after the recording") { try pendingRange() == nil }
    XCTAssertEqual(try ingest(startMs + 600_000), .committed)
  }
}
