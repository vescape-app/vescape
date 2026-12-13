import XCTest
@testable import VescapeCore

final class TelemetryParseFailuresTests: XCTestCase {
  private var recorded: [(message: String, extra: [String: Any?])] = []
  private lazy var failures = TelemetryParseFailures { [unowned self] message, extra in
    self.recorded.append((message, extra))
  }

  func testReportsFirstFailureOnceWithPayloadShapeAndAggregatesOnFlush() {
    for _ in 0..<5 { failures.capture((0..<40).map(UInt8.init)) }

    XCTAssertEqual(recorded.count, 1)
    XCTAssertEqual(recorded[0].message, "Invalid Refloat telemetry payload")
    XCTAssertEqual(recorded[0].extra["telemetry_parse_failed_count"] as? Int, 1)
    XCTAssertEqual(recorded[0].extra["payload_size"] as? Int, 40)
    XCTAssertEqual(recorded[0].extra["command_byte"] as? Int, 0)
    XCTAssertEqual(recorded[0].extra["mode_byte"] as? Int, 3)
    XCTAssertEqual((recorded[0].extra["payload_prefix_hex"] as? String)?.count, 64)

    failures.flush(reason: "reconnect")

    XCTAssertEqual(recorded.count, 2)
    XCTAssertEqual(recorded[1].message, "Telemetry parse failures aggregated")
    XCTAssertEqual(recorded[1].extra["reason"] as? String, "reconnect")
    XCTAssertEqual(recorded[1].extra["telemetry_parse_failed_count"] as? Int, 5)
    XCTAssertEqual(failures.count, 0)
  }

  func testFlushWithoutFailuresRecordsNothingAndNextFailureReportsAgain() {
    failures.flush(reason: "stop")
    XCTAssertTrue(recorded.isEmpty)

    failures.capture([1, 2])
    failures.flush(reason: "reconnect")
    failures.capture([1, 2])

    XCTAssertEqual(recorded.count, 3)
    XCTAssertEqual(recorded[2].extra["telemetry_parse_failed_count"] as? Int, 1)
  }
}
