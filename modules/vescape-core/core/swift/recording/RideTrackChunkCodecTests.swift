import VescapeCore
import XCTest

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/recording/RideTrackChunkCodecTest.kt
final class RideTrackChunkCodecTests: XCTestCase {
  private struct Fixture: Decodable {
    struct Fix: Decodable {
      let fixAtMs: Int64
      let latitudeE7: Int64
      let longitudeE7: Int64
      let accuracyCm: Int64?
      let gpsSpeedCentiMps: Int64?
      let bearingCentiDeg: Int64?
      let altitudeCm: Int64?
    }
    struct Chain: Decodable {
      let name: String
      let fixes: [Fix]
      var expected: [RideTrackFix] {
        fixes.map {
          RideTrackFix(
            fixAtMs: $0.fixAtMs, latitudeE7: $0.latitudeE7, longitudeE7: $0.longitudeE7, accuracyCm: $0.accuracyCm,
            gpsSpeedCentiMps: $0.gpsSpeedCentiMps, bearingCentiDeg: $0.bearingCentiDeg, altitudeCm: $0.altitudeCm)
        }
      }
    }
    struct Golden: Decodable {
      let chain: String
      let producer: String
      let base64: Data
    }
    struct Rejected: Decodable {
      let name: String
      let base64: Data
    }
    let chains: [Chain]
    let goldenBlobs: [Golden]
    let rejectedBlobs: [Rejected]
  }

  private func fixture() throws -> Fixture {
    let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    let data = try Data(contentsOf: root.appendingPathComponent("../../../shared/ride-track-chunk-codec-contract.json"))
    return try JSONDecoder().decode(Fixture.self, from: data)
  }

  func testEncodeDecodeRoundTripsExactly() throws {
    var produced = [[String: String]]()
    for chain in try fixture().chains {
      let blob = try RideTrackChunkCodec.encode(chain.expected)
      XCTAssertEqual(chain.expected, try RideTrackChunkCodec.decode(blob), chain.name)
      produced.append(["chain": chain.name, "producer": "ios", "base64": blob.base64EncodedString()])
    }
    if let path = ProcessInfo.processInfo.environment["VESCAPE_TRACK_CHUNK_GOLDEN_OUT"] {
      try JSONSerialization.data(withJSONObject: produced, options: [.prettyPrinted, .sortedKeys])
        .write(to: URL(fileURLWithPath: path))
    }
  }

  func testEveryPlatformsGoldenBlobDecodesToItsChain() throws {
    let fixture = try fixture()
    let chains = Dictionary(uniqueKeysWithValues: fixture.chains.map { ($0.name, $0.expected) })
    let expected = Set(["android", "ios"].flatMap { producer in chains.keys.map { "\(producer) \($0)" } })
    XCTAssertEqual(expected, Set(fixture.goldenBlobs.map { "\($0.producer) \($0.chain)" }))
    for blob in fixture.goldenBlobs {
      XCTAssertEqual(
        try XCTUnwrap(chains[blob.chain]), try RideTrackChunkCodec.decode(blob.base64), "\(blob.producer) \(blob.chain)")
    }
  }

  func testMalformedBlobsAreRejected() throws {
    for blob in try fixture().rejectedBlobs {
      XCTAssertThrowsError(try RideTrackChunkCodec.decode(blob.base64), blob.name) {
        XCTAssertTrue($0 is ChunkFormatError, blob.name)
      }
    }
  }

  func testEncoderRejectsAFixOutsideTheDeclaredWidth() {
    let fix = RideTrackFix(
      fixAtMs: 0, latitudeE7: 0, longitudeE7: 0, accuracyCm: Int64(Int32.max) + 1, gpsSpeedCentiMps: nil,
      bearingCentiDeg: nil, altitudeCm: nil)
    XCTAssertThrowsError(try RideTrackChunkCodec.encode([fix])) { XCTAssertTrue($0 is ChunkFormatError) }
  }
}
