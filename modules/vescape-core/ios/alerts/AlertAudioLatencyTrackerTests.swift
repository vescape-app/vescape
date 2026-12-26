import XCTest
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/alerts/AlertAudioLatencyTrackerTest.kt
final class AlertAudioLatencyTrackerTests: XCTestCase {
  func testSummarizesPercentilesCountsAndResets() throws {
    let tracker = AlertAudioLatencyTracker()
    XCTAssertNil(tracker.snapshotAndReset(audioRoute: "speaker", outputLatencyMs: 20))

    for ms in [5, 10, 15, 20, 120] as [Int64] {
      _ = tracker.recordPlay(sound: "arc/geiger.hard", kind: .tick, tier: .critical, latencyMs: ms, path: "ready", audioRoute: "speaker", outputLatencyMs: 20, cacheHit: true)
    }
    _ = tracker.recordPlay(sound: "arc/severity.warning", kind: .beep, tier: .critical, latencyMs: 12, path: "ready", audioRoute: "speaker", outputLatencyMs: 20, cacheHit: true)
    _ = tracker.recordVoiceOverrun(sound: "voice/speed", tier: .critical, overrunMs: 4, prepMs: 8, audioRoute: "speaker", outputLatencyMs: 20, cacheHit: true)
    _ = tracker.recordVoiceOverrun(sound: "voice/dutyCycle", tier: .critical, overrunMs: 130, prepMs: 210, audioRoute: "speaker", outputLatencyMs: 20, cacheHit: false)
    tracker.recordStaleVoiceDrop()

    let summary = try XCTUnwrap(tracker.snapshotAndReset(audioRoute: "speaker", outputLatencyMs: 20))
    XCTAssertEqual(summary.criticalTick, LatencyBucketSummary(count: 5, p50Ms: 15, p95Ms: 120, maxMs: 120))
    XCTAssertEqual(summary.criticalBeep, LatencyBucketSummary(count: 1, p50Ms: 12, p95Ms: 12, maxMs: 12))
    XCTAssertEqual(summary.criticalVoiceOverrun, LatencyBucketSummary(count: 2, p50Ms: 4, p95Ms: 130, maxMs: 130))
    XCTAssertEqual(summary.staleDrops, 1)
    XCTAssertEqual(summary.criticalCacheHits, 1)
    XCTAssertEqual(summary.criticalColdDecodes, 1)
    XCTAssertEqual(summary.audioRoute, "speaker")
    XCTAssertEqual(summary.outputLatencyMs, 20)
    XCTAssertNil(tracker.snapshotAndReset(audioRoute: "speaker", outputLatencyMs: 20))
  }

  func testReportsOutliersAtTierThresholdAndDedupesPerSession() throws {
    let tracker = AlertAudioLatencyTracker()
    XCTAssertNil(tracker.recordPlay(sound: "arc/geiger.hard", kind: .tick, tier: .critical, latencyMs: 99, path: "ready", audioRoute: "bt_a2dp"))
    let first = try XCTUnwrap(tracker.recordPlay(sound: "arc/geiger.hard", kind: .tick, tier: .critical, latencyMs: 100, path: "ready", audioRoute: "bt_a2dp"))
    XCTAssertTrue(first.reportCriticalToSentry)
    XCTAssertNil(tracker.recordPlay(sound: "arc/geiger.hard", kind: .tick, tier: .critical, latencyMs: 140, path: "ready", audioRoute: "bt_a2dp"))

    let secondSoundSameKind = try XCTUnwrap(tracker.recordPlay(sound: "arc/geiger.soft", kind: .tick, tier: .critical, latencyMs: 150, path: "ready", audioRoute: "bt_a2dp"))
    XCTAssertFalse(secondSoundSameKind.reportCriticalToSentry)

    XCTAssertNil(tracker.recordPlay(sound: "arc/severity.info", kind: .beep, tier: .lazy, latencyMs: 149, path: "ready", audioRoute: "bt_a2dp"))
    let lazyOutlier = try XCTUnwrap(tracker.recordPlay(sound: "arc/severity.info", kind: .beep, tier: .lazy, latencyMs: 150, path: "ready", audioRoute: "bt_a2dp"))
    XCTAssertFalse(lazyOutlier.reportCriticalToSentry)
  }
}
