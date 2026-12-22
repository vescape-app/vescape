import XCTest
@testable import VescapeCore

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/battery/SsbmsDriverTest.kt
final class SsbmsDriverTests: XCTestCase {
  private struct Contract: Decodable {
    struct Case: Decodable {
      let name: String
      let countReply: String
      let request: String
      let notifications: [String]
      let voltages: [Double]?
    }
    let countRequest: String
    let rejectedCountReplies: [String]
    let cases: [Case]
  }

  private func contract() throws -> Contract {
    let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    let data = try Data(contentsOf: root.appendingPathComponent("../../../shared/ssbms-protocol-contract.json"))
    return try JSONDecoder().decode(Contract.self, from: data)
  }

  func testDecodesTheSharedContract() throws {
    let contract = try contract()
    for item in contract.cases {
      let reader = SsbmsDriver().newReader()
      XCTAssertEqual(contract.countRequest, hex(reader.nextRequest()), item.name)
      XCTAssertEqual(.requestNext, reader.receive(bytes(item.countReply)), item.name)
      XCTAssertEqual(item.request, hex(reader.nextRequest()), item.name)

      let replies = item.notifications.compactMap { reader.receive(bytes($0)) }
      XCTAssertEqual(item.voltages.map { [.cells($0)] } ?? [], replies, item.name)
    }
  }

  func testRejectsCellCountsOutsideTheSupportedRange() throws {
    let contract = try contract()
    for reply in contract.rejectedCountReplies {
      let reader = SsbmsDriver().newReader()
      _ = reader.nextRequest()
      XCTAssertNil(reader.receive(bytes(reply)), reply)
      XCTAssertEqual(contract.countRequest, hex(reader.nextRequest()))
    }
  }

  func testSendsOnlySealedReadRequestsForEverySupportedCellCount() {
    for count in 1...32 {
      let reader = SsbmsDriver().newReader()
      var requests = [reader.nextRequest()]
      _ = reader.receive(countReply(UInt8(count)))
      requests.append(reader.nextRequest())
      for request in requests {
        XCTAssertEqual(8, request.count)
        XCTAssertEqual([0x16, 0x03], Array(request.prefix(2)))
        XCTAssertEqual(
          VescPacketCodec.crc16(Array(request.prefix(6))), UInt16(request[6]) | UInt16(request[7]) << 8)
      }
    }
  }

  func testMatchesAdvertisedNamesWithoutCase() {
    XCTAssertEqual("ssbms", BmsDrivers.matchingName("My ssbms 20S")?.typeId)
    XCTAssertNil(BmsDrivers.matchingName("XJBMS"))
    XCTAssertNil(BmsDrivers.matchingName(nil))
  }

  private func countReply(_ count: UInt8) -> [UInt8] {
    let body = bytes("1603020002") + [0, count]
    let crc = VescPacketCodec.crc16(body)
    return body + [UInt8(crc & 0xff), UInt8(crc >> 8)]
  }

  private func bytes(_ hex: String) -> [UInt8] {
    let digits = Array(hex)
    return stride(from: 0, to: digits.count, by: 2).map { UInt8(String(digits[$0...$0 + 1]), radix: 16)! }
  }

  private func hex(_ bytes: [UInt8]) -> String {
    bytes.map { String(format: "%02x", $0) }.joined()
  }
}
