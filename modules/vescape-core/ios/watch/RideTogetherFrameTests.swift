import XCTest
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/watch/RideTogetherFrameTest.kt
final class RideTogetherFrameTests: XCTestCase {
  func testAFrameSurvivesTheRoundTrip() {
    let frame = RideTogetherFrame(
      courseDeg: 45,
      spanM: 750,
      riders: [
        RideTogetherFrameRider(id: "a-1", name: "Ola", colorArgb: 0xFF38_BDF8, eastM: 12.5, northM: -40.25, stale: false),
        RideTogetherFrameRider(
          id: "b-2", name: "Żaneta", colorArgb: 0xFFF4_72B6, eastM: -300, northM: 800, stale: true,
          batteryPercent: 0, batteryLevel: .critical, heatLevel: .warning
        ),
        RideTogetherFrameRider(id: "c-3", name: "Kuba", colorArgb: 0, eastM: 1, northM: 2, stale: false, batteryPercent: 100),
      ]
    )

    XCTAssertEqual(RideTogetherFrameCodec.decode(RideTogetherFrameCodec.encode(frame)), frame)
  }

  func testNoCourseYetDecodesBackToNil() {
    let frame = RideTogetherFrame(courseDeg: nil, spanM: 600, riders: [])

    XCTAssertNil(RideTogetherFrameCodec.decode(RideTogetherFrameCodec.encode(frame))?.courseDeg)
  }

  func testLongNamesAreCutOnACharacterBoundary() {
    let frame = RideTogetherFrame(
      courseDeg: 0, spanM: 600,
      riders: [RideTogetherFrameRider(id: "x", name: String(repeating: "Ż", count: 40), colorArgb: 0, eastM: 1, northM: 1, stale: false)]
    )

    let decoded = RideTogetherFrameCodec.decode(RideTogetherFrameCodec.encode(frame))

    XCTAssertEqual(decoded?.riders.first?.name, String(repeating: "Ż", count: 16))
  }

  func testADifferentWireVersionIsIgnoredWhole() {
    var bytes = RideTogetherFrameCodec.encode(RideTogetherFrame(courseDeg: 0, spanM: 600, riders: []))
    bytes[0] = UInt8(WATCH_RIDE_TOGETHER_VERSION + 1)

    XCTAssertNil(RideTogetherFrameCodec.decode(bytes))
  }

  func testFieldsANewerPhoneAppendsToARiderRecordAreSkipped() {
    let rider = RideTogetherFrameRider(id: "a", name: "Ola", colorArgb: 0xFF00_FF00, eastM: 5, northM: 6, stale: false)
    var second = rider
    second.id = "b"
    let base = [UInt8](RideTogetherFrameCodec.encode(RideTogetherFrame(courseDeg: 10, spanM: 600, riders: [rider, second])))
    let header = 1 + 4 + 4 + 1
    var out = Array(base[0..<header])
    var at = header
    for _ in 0..<2 {
      let length = Int(base[at])
      out.append(UInt8(length + 2))
      out.append(contentsOf: base[(at + 1)...(at + length)])
      out.append(contentsOf: [7, 9])
      at += 1 + length
    }

    XCTAssertEqual(RideTogetherFrameCodec.decode(Data(out))?.riders, [rider, second])
  }

  private func withRecordsCut(_ bytes: Data, riders: Int, drop: Int) -> Data {
    let base = [UInt8](bytes)
    let header = 1 + 4 + 4 + 1
    var out = Array(base[0..<header])
    var at = header
    for _ in 0..<riders {
      let length = Int(base[at])
      out.append(UInt8(length - drop))
      out.append(contentsOf: base[(at + 1)...(at + length - drop)])
      at += 1 + length
    }
    return Data(out)
  }

  func testARecordFromAPhoneBeforeBatteryAndHeatDecodesAsNoBatteryAndNormalLevels() {
    let rider = RideTogetherFrameRider(
      id: "a", name: "Ola", colorArgb: 0, eastM: 5, northM: 6, stale: false,
      batteryPercent: 12, batteryLevel: .warning, heatLevel: .critical
    )
    let bytes = RideTogetherFrameCodec.encode(RideTogetherFrame(courseDeg: 10, spanM: 600, riders: [rider]))

    let decoded = RideTogetherFrameCodec.decode(withRecordsCut(bytes, riders: 1, drop: 3))

    var expected = rider
    expected.batteryPercent = nil
    expected.batteryLevel = .normal
    expected.heatLevel = .normal
    XCTAssertEqual(decoded?.riders, [expected])
  }

  func testAWristFromBeforeBatteryAndHeatReadsTheRecordsItKnowsAndSkipsTheRest() {
    let riders = [
      RideTogetherFrameRider(id: "a", name: "Ola", colorArgb: 0, eastM: 5, northM: 6, stale: true, batteryPercent: 9, batteryLevel: .critical),
      RideTogetherFrameRider(id: "b", name: "Kuba", colorArgb: 0, eastM: -7, northM: 8, stale: false, heatLevel: .warning),
    ]
    let bytes = [UInt8](RideTogetherFrameCodec.encode(RideTogetherFrame(courseDeg: 10, spanM: 600, riders: riders)))
    var at = 1 + 4 + 4
    let count = Int(bytes[at])
    at += 1
    var read: [(id: String, stale: Bool)] = []
    for _ in 0..<count {
      let end = at + 1 + Int(bytes[at])
      let idLength = Int(bytes[at + 1])
      let id = String(decoding: bytes[(at + 2)..<(at + 2 + idLength)], as: UTF8.self)
      let nameAt = at + 2 + idLength
      let flagsAt = nameAt + 1 + Int(bytes[nameAt]) + 4 + 4 + 4
      read.append((id, bytes[flagsAt] & 1 != 0))
      at = end
    }

    XCTAssertEqual(read.map(\.id), ["a", "b"])
    XCTAssertEqual(read.map(\.stale), [true, false])
    XCTAssertEqual(at, bytes.count)
  }

  func testATruncatedPayloadDecodesToNothing() {
    let bytes = RideTogetherFrameCodec.encode(
      RideTogetherFrame(
        courseDeg: 0, spanM: 600,
        riders: [RideTogetherFrameRider(id: "a", name: "Ola", colorArgb: 0, eastM: 1, northM: 1, stale: false)]
      )
    )

    XCTAssertNil(RideTogetherFrameCodec.decode(bytes.dropLast(3)))
    XCTAssertNil(RideTogetherFrameCodec.decode(Data()))
  }
}
