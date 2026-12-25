import XCTest
@testable import VescapeCore

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/faults/VescFaultCaptureTrackerTest.kt
final class VescFaultCaptureTrackerTests: XCTestCase {
  private final class FakeStore: VescFaultCaptureStoring {
    var captures: [String: VescFaultCapture] = [:]
    var samples: [String: [VescFaultCaptureSample]] = [:]

    func saveCapture(_ capture: VescFaultCapture, samples: [VescFaultCaptureSample]) {
      captures[capture.occurrenceId] = capture
      self.samples[capture.occurrenceId] = samples
    }

    func getCapture(_ occurrenceId: String) -> VescFaultCapture? { captures[occurrenceId] }
    func getSamples(_ occurrenceId: String) -> [VescFaultCaptureSample] { samples[occurrenceId] ?? [] }
  }

  private let open: Int64 = 1_700_000_000_000

  private func telemetry(_ atMs: Int64, hasFault: Bool = false) -> RefloatTelemetry {
    RefloatTelemetry(
      hasFault: hasFault,
      faultCode: hasFault ? 9 : 0,
      pitch: 1.5,
      roll: -0.5,
      balancePitch: 1.0,
      balanceCurrent: 3.0,
      speed: 24.0,
      batteryVoltage: 78.4,
      motorCurrent: 18.0,
      batteryCurrent: 12.0,
      erpm: 1400,
      dutyCycle: 0.42,
      state: 1,
      switchState: 2,
      adc1: 3.2,
      adc2: 3.1,
      odometer: 123.0,
      totalOdometer: nil,
      tempMosfet: 36.5,
      tempMotor: 41.0,
      avgLatency: 10,
      pullRateHz: 20.0,
      lastPacketAt: atMs
    )
  }

  func testRingBufferRetainsFiveSecondsAndIgnoresFaultFrames() {
    let store = FakeStore()
    let tracker = VescFaultCaptureTracker(store: store)
    tracker.recordTelemetry(telemetry(open - 5_001))
    tracker.recordTelemetry(telemetry(open - 5_000))
    tracker.recordTelemetry(telemetry(open - 2_000))
    tracker.recordTelemetry(telemetry(open - 1_000, hasFault: true))
    tracker.recordTelemetry(telemetry(open))

    tracker.capturePast(occurrenceId: "occ", boardId: "board", openedAtMs: open)

    let captured = store.samples["occ"] ?? []
    XCTAssertEqual(captured.map(\.capturedAtMs), [open - 5_000, open - 2_000, open])
    XCTAssertEqual(store.captures["occ"]?.sampleCount, 3)
    XCTAssertEqual(captured.last?.speed, 24.0)
    XCTAssertEqual(captured.last?.erpm, 1400.0)
    XCTAssertEqual(captured.last?.state, 1)
  }

  func testExternalRecentSamplesOverridesInternalBufferAndFiltersFiveSeconds() {
    let store = FakeStore()
    let tracker = VescFaultCaptureTracker(store: store)
    tracker.recordTelemetry(telemetry(open - 100))
    tracker.recentSamples = {
      [self.open - 5_001, self.open - 5_000, self.open, self.open + 1].compactMap {
        VescFaultCaptureSample.fromLiveSample(["lastPacketAt": $0, "speed": 20.0])
      }
    }

    tracker.capturePast(occurrenceId: "occ", boardId: "board", openedAtMs: open)

    XCTAssertEqual(store.samples["occ"]?.map(\.capturedAtMs), [open - 5_000, open])
    XCTAssertEqual(store.captures["occ"]?.sampleCount, 2)
  }

  func testClearBufferAndMissingTelemetryCreateEmptyCompletedCapture() {
    let store = FakeStore()
    let tracker = VescFaultCaptureTracker(store: store)
    tracker.recordTelemetry(telemetry(open - 1_000))
    tracker.clearBuffer()

    tracker.capturePast(occurrenceId: "occ", boardId: "board", openedAtMs: open)

    XCTAssertEqual(store.captures["occ"]?.sampleCount, 0)
    XCTAssertEqual(store.samples["occ"]?.count, 0)
  }

  func testCollectionOffCreatesNothing() {
    let store = FakeStore()
    let tracker = VescFaultCaptureTracker(store: store)
    tracker.recordTelemetry(telemetry(open - 1_000))
    tracker.setCollectionEnabled(false)

    tracker.capturePast(occurrenceId: "occ", boardId: "board", openedAtMs: open)

    XCTAssertTrue(store.captures.isEmpty)
  }
}
