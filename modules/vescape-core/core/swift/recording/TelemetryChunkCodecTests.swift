import VescapeCore
import XCTest

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/recording/TelemetryChunkCodecTest.kt
final class TelemetryChunkCodecTests: XCTestCase {
  private struct Fixture: Decodable {
    struct Sample: Decodable {
      let capturedAtMs: Int64
      let elapsedRealtimeMs: Int64
      let canId: Int32?
      let flags: Int32
      let changedMask1: Int?
      let values: [Int64?]

      func sample(values: [Int64?]) -> TelemetrySample {
        TelemetrySample(
          capturedAtMs: capturedAtMs, elapsedRealtimeMs: elapsedRealtimeMs, canId: canId, flags: flags, values: values)
      }
    }
    struct Chain: Decodable {
      let name: String
      let frames: [Sample]
      let samples: [Sample]
      var expected: [TelemetrySample] { samples.map { $0.sample(values: $0.values) } }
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
    let data = try Data(contentsOf: root.appendingPathComponent("../../../shared/telemetry-chunk-codec-contract.json"))
    return try JSONDecoder().decode(Fixture.self, from: data)
  }

  func testCanonicalReconstructionHonoursMasks() throws {
    for chain in try fixture().chains {
      var values = [Int64?](repeating: nil, count: TELEMETRY_CHUNK_VALUE_COLUMNS)
      let reconstructed = try chain.frames.map { frame -> TelemetrySample in
        reconstructTelemetryValues(
          &values, flags: Int(frame.flags), changedMask1: try XCTUnwrap(frame.changedMask1), row: frame.values)
        return frame.sample(values: values)
      }
      XCTAssertEqual(chain.expected, reconstructed, chain.name)
    }
  }

  func testEncodeDecodeRoundTripsExactly() throws {
    var produced = [[String: String]]()
    for chain in try fixture().chains {
      let blob = try TelemetryChunkCodec.encode(chain.expected)
      XCTAssertEqual(chain.expected, try TelemetryChunkCodec.decode(blob), chain.name)
      produced.append(["chain": chain.name, "producer": "ios", "base64": blob.base64EncodedString()])
    }
    if let path = ProcessInfo.processInfo.environment["VESCAPE_CHUNK_GOLDEN_OUT"] {
      try JSONSerialization.data(withJSONObject: produced, options: [.prettyPrinted, .sortedKeys])
        .write(to: URL(fileURLWithPath: path))
    }
  }

  func testEveryPlatformsGoldenBlobDecodesToItsChain() throws {
    let fixture = try fixture()
    let chains = Dictionary(uniqueKeysWithValues: fixture.chains.map { ($0.name, $0.expected) })
    XCTAssertEqual(["android", "ios"], Set(fixture.goldenBlobs.map(\.producer)))
    for blob in fixture.goldenBlobs {
      XCTAssertEqual(
        try XCTUnwrap(chains[blob.chain]), try TelemetryChunkCodec.decode(blob.base64), "\(blob.producer) \(blob.chain)")
    }
  }

  func testMalformedBlobsAreRejected() throws {
    for blob in try fixture().rejectedBlobs {
      XCTAssertThrowsError(try TelemetryChunkCodec.decode(blob.base64), blob.name) {
        XCTAssertTrue($0 is ChunkFormatError, blob.name)
      }
    }
  }

  func testEncoderRejectsValuesOutsideDeclaredWidth() {
    var values = [Int64?](repeating: nil, count: TELEMETRY_CHUNK_VALUE_COLUMNS)
    values[0] = Int64(Int32.max) + 1
    let sample = TelemetrySample(capturedAtMs: 0, elapsedRealtimeMs: 0, canId: nil, flags: 0, values: values)
    XCTAssertThrowsError(try TelemetryChunkCodec.encode([sample])) { XCTAssertTrue($0 is ChunkFormatError) }
  }
}
