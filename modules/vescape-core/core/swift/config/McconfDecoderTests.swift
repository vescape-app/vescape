@testable import VescapeCore
import XCTest

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/config/McconfDecoderTest.kt
final class McconfDecoderTests: XCTestCase {
  private let boardBlob: [UInt8] = {
    let root = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .deletingLastPathComponent()
    let url = root.appendingPathComponent("shared/fixtures/mcconf/thor301-release_6_05.bin")
    return [UInt8](try! Data(contentsOf: url))
  }()

  func testRealBoardBlobDecodesToTheValuesVescToolShowed() {
    guard case let .decoded(signature, firmware, values) = McconfDecoder.decode(boardBlob) else {
      return XCTFail("expected a decode, got \(McconfDecoder.decode(boardBlob))")
    }
    XCTAssertEqual(signature, 1_065_524_471)
    XCTAssertEqual(firmware, "release_6_05")

    XCTAssertEqual(values["l_temp_fet_start"]!, 70.0, accuracy: 0.001)
    XCTAssertEqual(values["l_temp_fet_end"]!, 80.0, accuracy: 0.001)
    XCTAssertEqual(values["l_temp_motor_start"]!, 80.0, accuracy: 0.001)
    XCTAssertEqual(values["l_temp_motor_end"]!, 90.0, accuracy: 0.001)

    XCTAssertEqual(values["l_current_max"]!, 160.0, accuracy: 0.001)
    XCTAssertEqual(values["l_current_min"]!, -160.0, accuracy: 0.001)
    XCTAssertEqual(values["l_in_current_max"]!, 70.0, accuracy: 0.001)
    XCTAssertEqual(values["l_abs_current_max"]!, 240.0, accuracy: 0.001)
    XCTAssertEqual(values["l_battery_cut_start"]!, 54.0, accuracy: 0.001)
    XCTAssertEqual(values["l_battery_cut_end"]!, 50.0, accuracy: 0.001)

    XCTAssertEqual(values["m_encoder_counts"]!, 8192.0, accuracy: 0.001)
    XCTAssertEqual(values["m_fault_stop_time_ms"]!, 50.0, accuracy: 0.001)
    XCTAssertEqual(values["m_ntc_motor_beta"]!, 3380.0, accuracy: 0.001)
    XCTAssertEqual(values["si_motor_poles"]!, 30.0, accuracy: 0.001)
    XCTAssertEqual(values["si_wheel_diameter"]!, 0.306, accuracy: 0.001)
    XCTAssertEqual(values["si_battery_cells"]!, 20.0, accuracy: 0.001)
    XCTAssertEqual(values["bms.t_limit_start"]!, 45.0, accuracy: 0.001)
    XCTAssertEqual(values["bms.vmin_limit_start"]!, 2.9, accuracy: 0.001)
  }

  func testUnknownSignatureDecodesNothingRatherThanGuessing() {
    var blob = [UInt8](repeating: 0, count: 477)
    blob[0] = 0xDE
    blob[1] = 0xAD
    blob[2] = 0xBE
    blob[3] = 0xEF

    guard case let .unknownSignature(signature, _) = McconfDecoder.decode(blob) else {
      return XCTFail("expected unknownSignature, got \(McconfDecoder.decode(blob))")
    }
    XCTAssertEqual(signature, 0xDEAD_BEEF)
  }

  func testBlobShorterThanItsLayoutIsMalformedNotPartiallyDecoded() {
    guard case .malformed = McconfDecoder.decode(Array(boardBlob.prefix(120))) else {
      return XCTFail("expected malformed")
    }
  }

  func testBlobLongerThanItsLayoutIsMalformedNotPrefixDecoded() {
    guard case .malformed = McconfDecoder.decode(boardBlob + [UInt8](repeating: 0, count: 8)) else {
      return XCTFail("expected malformed")
    }
  }

  func testEveryLayoutHasAscendingOffsetsThatFitItsDeclaredLength() {
    for (signature, layout) in McconfLayouts.bySignature {
      XCTAssertEqual(signature, layout.signature)
      var expected = 4
      for field in layout.fields {
        XCTAssertEqual(field.offset, expected, "\(layout.firmware) \(field.id)")
        expected += field.type.byteSize
      }
      XCTAssertEqual(layout.totalBytes, expected, layout.firmware)
    }
  }
}
