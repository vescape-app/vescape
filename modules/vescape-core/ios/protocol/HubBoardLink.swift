import VescapeCore
import Foundation
@testable import VescapeNative

struct TestFailure: LocalizedError {
  let errorDescription: String?

  init(_ message: String) { errorDescription = message }

  static func check(_ condition: Bool, _ message: @autoclosure () -> String) throws {
    guard condition else { throw TestFailure(message()) }
  }

  static func decoded<T>(_ result: RefloatConfigProtocolResult<T>) throws -> T {
    switch result {
    case .success(let value): return value
    case .failure(let message): throw TestFailure(message)
    }
  }
}

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/protocol/HubBoardLink.kt `writeTestResult`
func writeTestResult(_ path: String, seconds: Double) throws {
  try String(seconds).write(toFile: path, atomically: true, encoding: .utf8)
}

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/protocol/HubBoardLink.kt `HubBoardLink`
final class HubBoardLink: @unchecked Sendable {
  private let socket: URLSessionWebSocketTask
  private let frames = VescPacketReassembler()

  init(socketUrl: URL) {
    socket = URLSession.shared.webSocketTask(with: socketUrl)
    socket.resume()
  }

  func close() {
    socket.cancel(with: .normalClosure, reason: nil)
  }

  func connect() async throws {
    try await socket.send(.string(#"{"type":"hello","platform":"ios"}"#))
    try await socket.send(.string(#"{"type":"connect"}"#))
    while true {
      guard case .string(let text) = try await socket.receive() else {
        throw TestFailure("Received VESC data before link ready")
      }
      if try messageType(text) == "ready" { return }
    }
  }

  func request(_ payload: [UInt8], label: String) async throws -> [UInt8] {
    do {
      try await socket.send(.data(Data(VescPacketCodec.encode(payload))))
      while true {
        switch try await socket.receive() {
        case .data(let data):
          let packets = frames.feed(Array(data))
          if packets.isEmpty { continue }
          try TestFailure.check(packets.count == 1 && packets[0].first == payload.first, "Unexpected VESC reply")
          return packets[0]
        case .string(let text):
          _ = try messageType(text)
        @unknown default:
          throw TestFailure("Unknown WebSocket message")
        }
      }
    } catch {
      throw TestFailure("\(label): \(error.localizedDescription)")
    }
  }

  func readSchema() async throws -> RefloatConfigSchema {
    let sliceBytes = 400
    var blob: [UInt8] = []
    var total = sliceBytes
    repeat {
      let offset = blob.count
      let length = min(sliceBytes, total - offset)
      let request = RefloatConfigProtocol.buildGetCustomConfigXml(
        transport: .direct, confInd: 0, length: length, offset: offset
      )
      let reply = try await self.request(request, label: "GET_CUSTOM_CONFIG_XML at \(offset)")
      let chunk = try TestFailure.decoded(RefloatConfigProtocol.parseCustomConfigXmlResponse(reply))
      try TestFailure.check(
        chunk.confInd == 0 && chunk.offset == offset && !chunk.chunk.isEmpty
          && chunk.chunk.count == min(length, chunk.totalLength - offset),
        "Invalid confxml slice at \(offset)"
      )
      try TestFailure.check(
        chunk.totalLength > 4 && (offset == 0 || chunk.totalLength == total),
        "Invalid confxml total length"
      )
      total = chunk.totalLength
      blob.append(contentsOf: chunk.chunk)
    } while blob.count < total
    try TestFailure.check(blob.count == total, "Incomplete confxml download")
    try TestFailure.check(
      blob.count >= 6 && blob[4] == 0x78 && VescNumeric.uint16(blob, 4) % 31 == 0,
      "Expected zlib-compressed confxml after the length header"
    )
    let schema = try RefloatConfigSchemaParser.parse(blob)
    try TestFailure.check(
      schema.rawXml.utf8.count == Int(VescNumeric.uint32(blob, 0)),
      "Inflated confxml has the wrong length"
    )
    return schema
  }

  func readConfig() async throws -> RefloatConfigBytes {
    let request = RefloatConfigProtocol.buildGetCustomConfig(transport: .direct, confInd: 0)
    let reply = try await self.request(request, label: "GET_CUSTOM_CONFIG")
    let config = try TestFailure.decoded(RefloatConfigProtocol.parseCustomConfigResponse(reply))
    try TestFailure.check(config.confInd == 0, "Unexpected custom config index")
    return config
  }

  func writeConfig(_ bytes: [UInt8], signature: UInt32) async throws {
    let request = RefloatConfigProtocol.buildSetCustomConfig(
      transport: .direct, confInd: 0, packageSignature: signature, configBytes: bytes
    )
    let reply = try await self.request(request, label: "SET_CUSTOM_CONFIG")
    _ = try TestFailure.decoded(RefloatConfigProtocol.parseSetCustomConfigResponse(reply))
  }

  func writeRejectedConfig(_ bytes: [UInt8], signature: UInt32, firmware: String) async throws {
    guard let major = firmware.split(separator: ".").first.flatMap({ Int($0) }), major >= 8 else {
      try await writeConfig(bytes, signature: signature)
      return
    }
    let request = RefloatConfigProtocol.buildSetCustomConfig(
      transport: .direct, confInd: 0, packageSignature: signature, configBytes: bytes
    )
    try await socket.send(.data(Data(VescPacketCodec.encode(request))))
    _ = try await readConfig()
  }

  private func messageType(_ text: String) throws -> String? {
    let message = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any]
    let type = message?["type"] as? String
    if type == "lost" { throw TestFailure("Link lost: \(text)") }
    return type
  }
}
