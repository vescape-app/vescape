import XCTest

@testable import VescapeCore

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/recording/RideRecordingGateTest.kt
final class RideRecordingGateTests: XCTestCase {
  private var gate = RideRecordingGate()

  @discardableResult
  private func connect(_ boardId: String = "b1", startRequested: Bool = false) -> Bool {
    gate.beginBoardSession(boardId: boardId, startRequested: startRequested)
  }

  func testAutoRecordingStartsOnlyAtFirstBoardReady() {
    XCTAssertFalse(connect())
    XCTAssertFalse(gate.isRecording)
    XCTAssertTrue(gate.boardReady(autoRecording: true))
    gate.started(boardId: "b1", nowMs: 1_000)
    XCTAssertFalse(gate.boardReady(autoRecording: true))
  }

  func testAutoRecordingStaysOffWhenDisabled() {
    connect()
    XCTAssertFalse(gate.boardReady(autoRecording: false))
    XCTAssertFalse(gate.boardReady(autoRecording: true))
  }

  func testExplicitStopBlocksAutoRecordingUntilNextBoardSession() {
    connect()
    _ = gate.boardReady(autoRecording: false)
    _ = gate.manualStart()
    gate.started(boardId: "b1", nowMs: 1_000)
    XCTAssertEqual(gate.manualStop(), RecordingSpan(boardId: "b1", startedAtMs: 1_000))
    XCTAssertFalse(gate.boardReady(autoRecording: true))
    _ = gate.endBoardSession()
    connect()
    XCTAssertTrue(gate.boardReady(autoRecording: true))
  }

  func testRecordingCarriesIntoANewSessionForTheSameBoard() {
    connect()
    gate.started(boardId: "b1", nowMs: 1_000)
    XCTAssertTrue(connect("b1"))
    XCTAssertFalse(gate.isRecording)
    gate.started(boardId: "b1", nowMs: 2_000)
    XCTAssertFalse(connect("b2"))
  }

  func testStartRequestOpensRecordingAtSessionBegin() {
    XCTAssertTrue(connect(startRequested: true))
  }

  func testEndBoardSessionReturnsTheSpanOnlyWhileRecording() {
    connect()
    XCTAssertNil(gate.endBoardSession())
    connect()
    gate.started(boardId: "b1", nowMs: 5_000)
    XCTAssertEqual(gate.endBoardSession(), RecordingSpan(boardId: "b1", startedAtMs: 5_000))
    XCTAssertFalse(gate.isRecording)
  }

  func testConnectionLostMarkerIsWrittenOncePerDropout() {
    connect()
    XCTAssertNil(gate.connectionLostMarkerAt(lastTelemetryAtMs: 1_000))
    gate.started(boardId: "b1", nowMs: 500)
    XCTAssertNil(gate.connectionLostMarkerAt(lastTelemetryAtMs: nil))
    XCTAssertNil(gate.connectionLostMarkerAt(lastTelemetryAtMs: 0))
    XCTAssertEqual(gate.connectionLostMarkerAt(lastTelemetryAtMs: 1_000), 1_000)
    XCTAssertNil(gate.connectionLostMarkerAt(lastTelemetryAtMs: 1_000))
    _ = gate.boardReady(autoRecording: false)
    XCTAssertEqual(gate.connectionLostMarkerAt(lastTelemetryAtMs: 1_000), 1_000)
    XCTAssertEqual(gate.connectionLostMarkerAt(lastTelemetryAtMs: 3_000), 3_000)
  }

  func testRecordingSurvivesReconnectWithoutANewBoardSession() {
    connect()
    _ = gate.boardReady(autoRecording: true)
    gate.started(boardId: "b1", nowMs: 1_000)
    _ = gate.connectionLostMarkerAt(lastTelemetryAtMs: 2_000)
    XCTAssertTrue(gate.isRecording)
    XCTAssertFalse(gate.boardReady(autoRecording: true))
    XCTAssertTrue(gate.isRecording)
  }

  func testStorageFailureStopsRecording() {
    connect()
    gate.started(boardId: "b1", nowMs: 1_000)
    gate.storageFailed()
    XCTAssertFalse(gate.isRecording)
    XCTAssertNil(gate.endBoardSession())
  }

  func testAContinuedWatchRecordingStartsWithTheBoardSession() {
    XCTAssertTrue(gate.beginBoardSession(boardId: "b1", startRequested: false, recordingIntent: .continue))
    gate.started(boardId: "b1", nowMs: 1_000)
    XCTAssertFalse(gate.boardReady(autoRecording: false))
  }

  func testARecordingStoppedOnTheWatchStaysStoppedUntilTheRiderStartsIt() {
    XCTAssertFalse(gate.beginBoardSession(boardId: "b1", startRequested: true, recordingIntent: .stopped))
    XCTAssertFalse(gate.boardReady(autoRecording: true))
    XCTAssertTrue(gate.manualStart())
    _ = gate.endBoardSession()
    connect()
    XCTAssertTrue(gate.boardReady(autoRecording: true))
  }

  func testAWatchRideWithoutAnIntentFollowsThePhoneSettings() {
    XCTAssertFalse(gate.beginBoardSession(boardId: "b1", startRequested: false, recordingIntent: .default))
    XCTAssertTrue(gate.boardReady(autoRecording: true))
    XCTAssertTrue(gate.beginBoardSession(boardId: "b1", startRequested: true, recordingIntent: .default))
  }
}
