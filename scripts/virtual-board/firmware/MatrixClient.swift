import Foundation

private struct MatrixFailure: LocalizedError {
  let errorDescription: String?

  init(_ message: String) { errorDescription = message }
}

private func require(_ condition: Bool, _ message: String) throws {
  guard condition else { throw MatrixFailure(message) }
}

private func decoded<T>(_ result: RefloatConfigProtocolResult<T>) throws -> T {
  switch result {
  case .success(let value): return value
  case .failure(let message): throw MatrixFailure(message)
  }
}

private final class BoardConnection {
  private let socket: URLSessionWebSocketTask
  private let frames = VescPacketReassembler()

  init(url: URL) {
    socket = URLSession.shared.webSocketTask(with: url)
    socket.resume()
  }

  deinit { socket.cancel(with: .normalClosure, reason: nil) }

  func connect() async throws {
    try await socket.send(.string(#"{"type":"hello","platform":"ios"}"#))
    try await socket.send(.string(#"{"type":"connect"}"#))
    while true {
      guard case .string(let text) = try await socket.receive() else {
        throw MatrixFailure("Received VESC data before link ready")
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
          try require(packets.count == 1 && packets[0].first == payload.first, "Unexpected VESC reply")
          return packets[0]
        case .string(let text):
          _ = try messageType(text)
        @unknown default:
          throw MatrixFailure("Unknown WebSocket message")
        }
      }
    } catch {
      throw MatrixFailure("\(label): \(error.localizedDescription)")
    }
  }

  private func messageType(_ text: String) throws -> String? {
    let message = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any]
    let type = message?["type"] as? String
    if type == "lost" { throw MatrixFailure("Link lost: \(text)") }
    return type
  }
}

@main
private enum MatrixClient {
  static func main() async {
    let args = CommandLine.arguments
    do {
      guard args.count == 5, let url = URL(string: args[1]), let pitchDeg = Double(args[4]) else {
        throw MatrixFailure("Expected WebSocket URL, firmware version, Refloat version and pitch")
      }
      let board = BoardConnection(url: url)
      try await board.connect()
      try await checkHandshake(board, firmware: args[2], refloat: args[3])
      try await checkMotorConfig(board, firmware: args[2])
      try await checkTelemetry(board, pitchDeg: pitchDeg)
      let schema = try await readSchema(board)
      try await checkConfigWrites(board, schema: schema)
    } catch {
      let message = (error as? RefloatConfigSchemaException)?.message
        ?? (error as? RefloatConfigEncodeException)?.message
        ?? error.localizedDescription
      FileHandle.standardError.write(Data("\(message)\n".utf8))
      exit(1)
    }
  }

  private static func checkHandshake(_ board: BoardConnection, firmware: String, refloat: String) async throws {
    let fw = try await board.request([UInt8(COMM_FW_VERSION)], label: "FW_VERSION")
    guard let version = parseFwVersion(payload: fw) else { throw MatrixFailure("Missing VESC version") }
    if !firmware.isEmpty {
      try require(
        version.components(separatedBy: " · ").first == "FW \(firmware)",
        "Unexpected VESC version \(version)"
      )
    }
    let v1 = try await board.request(
      [UInt8(COMM_CUSTOM_APP_DATA), UInt8(REFLOAT_MAGIC), UInt8(REFLOAT_GET_INFO)],
      label: "REFLOAT_GET_INFO v1"
    )
    let v2 = try await board.request(
      RefloatConfigProtocol.buildGetInfo(transport: .direct),
      label: "REFLOAT_GET_INFO v2"
    )
    let infoV1 = try decoded(RefloatConfigProtocol.parseGetInfoResponse(v1))
    let infoV2 = try decoded(RefloatConfigProtocol.parseGetInfoResponse(v2))
    guard let baseV2 = RefloatConfigProtocol.normalizeBaseVersion(infoV2.version) else {
      throw MatrixFailure("Invalid Refloat INFO v2 version \(infoV2.version)")
    }
    let parts = baseV2.split(separator: ".")
    try require(parts.count == 3 && v2[3] == 2, "Expected Refloat INFO v2, got \(infoV2.version)")
    try require(
      infoV1.version == "Float/Refloat \(parts.prefix(2).joined(separator: "."))",
      "Unexpected Refloat INFO v1 version \(infoV1.version)"
    )
    if !refloat.isEmpty {
      try require(baseV2 == refloat, "Expected Refloat \(refloat), got \(infoV2.version)")
    }
  }

  private static func checkMotorConfig(_ board: BoardConnection, firmware: String) async throws {
    let reply = try await board.request([UInt8(COMM_GET_MCCONF)], label: "GET_MCCONF")
    switch McconfDecoder.decode(Array(reply.dropFirst())) {
    case .decoded(_, let layout, let values):
      if !firmware.isEmpty {
        let expected = "release_" + firmware.replacingOccurrences(of: ".", with: "_")
        try require(layout == expected, "Expected MCCONF layout \(expected), got \(layout)")
      }
      try require(!values.isEmpty && values.values.allSatisfy(\.isFinite), "Invalid MCCONF values")
    case .unknownSignature(let signature, let byteCount):
      throw MatrixFailure("Unknown MCCONF signature \(signature) (\(byteCount) bytes)")
    case .malformed(let reason):
      throw MatrixFailure("Invalid MCCONF: \(reason)")
    }
  }

  private static func checkTelemetry(_ board: BoardConnection, pitchDeg: Double) async throws {
    let request = RefloatConfigProtocol.buildGetAllData(transport: .direct, version: 3)
    let reply = try await board.request(request, label: "ALLDATA mode 3")
    guard reply.count >= 55, reply[3] == 3,
      let value = parseRefloatGetAllData(payload: reply, avgLatency: nil, packetAt: 0, pullRateHz: nil)
    else { throw MatrixFailure("Could not decode ALLDATA mode 3") }
    try require(abs(value.pitch - pitchDeg) <= 0.1, "ALLDATA pitch \(value.pitch), expected \(pitchDeg)")
    try require(value.batteryVoltage > 0 && value.totalOdometer != nil, "Missing ALLDATA voltage or total odometer")
  }

  private static func readSchema(_ board: BoardConnection) async throws -> RefloatConfigSchema {
    let sliceBytes = 400
    var blob: [UInt8] = []
    var total = sliceBytes
    repeat {
      let offset = blob.count
      let length = min(sliceBytes, total - offset)
      let request = RefloatConfigProtocol.buildGetCustomConfigXml(
        transport: .direct, confInd: 0, length: length, offset: offset
      )
      let reply = try await board.request(request, label: "GET_CUSTOM_CONFIG_XML at \(offset)")
      let chunk = try decoded(RefloatConfigProtocol.parseCustomConfigXmlResponse(reply))
      try require(
        chunk.offset == offset && chunk.chunk.count == min(length, chunk.totalLength - offset),
        "Invalid confxml slice at \(offset)"
      )
      try require(
        chunk.totalLength > 4 && (offset == 0 || chunk.totalLength == total),
        "Invalid confxml total length"
      )
      total = chunk.totalLength
      blob.append(contentsOf: chunk.chunk)
    } while blob.count < total
    let schema = try RefloatConfigSchemaParser.parse(blob)
    try require(schema.rawXml.utf8.count == Int(VescNumeric.uint32(blob, 0)), "Inflated confxml has the wrong length")
    return schema
  }

  private static func checkConfigWrites(_ board: BoardConnection, schema: RefloatConfigSchema) async throws {
    func read() async throws -> RefloatConfigBytes {
      let request = RefloatConfigProtocol.buildGetCustomConfig(transport: .direct, confInd: 0)
      let reply = try await board.request(request, label: "GET_CUSTOM_CONFIG")
      return try decoded(RefloatConfigProtocol.parseCustomConfigResponse(reply))
    }
    func write(_ bytes: [UInt8], signature: UInt32) async throws {
      let request = RefloatConfigProtocol.buildSetCustomConfig(
        transport: .direct, confInd: 0, packageSignature: signature, configBytes: bytes
      )
      let reply = try await board.request(request, label: "SET_CUSTOM_CONFIG")
      _ = try decoded(RefloatConfigProtocol.parseSetCustomConfigResponse(reply))
    }
    let original = try await read()
    let schemaBytes = schema.fields.last.map { $0.offset + $0.type.byteSize }
    try require(original.config.count == schemaBytes, "Custom config byte count disagrees with confxml schema")
    let values = RefloatConfigFieldDecoder.decodeFieldMap(schema: schema, rawConfig: original.config)
    guard values.count == schema.fields.count, let kp = values["kp"] as? Double else {
      throw MatrixFailure("Could not decode custom config fields")
    }
    let updated = try RefloatConfigEncoder.encode(
      schema: schema, rawConfig: original.config, fields: ["kp": kp + 0.35], overlay: .empty
    )
    try require(updated != original.config, "Expected a change to the kp wire value")
    try await write(updated, signature: original.packageSignature)
    let afterGood = try await read()
    try require(afterGood.packageSignature == original.packageSignature, "Custom config signature changed after write")
    if case .failure(let reason) = RefloatConfigWriteVerifier.verify(
      schema: schema, written: updated, readBack: afterGood.config
    ) {
      throw MatrixFailure(reason)
    }
    try await write(original.config, signature: original.packageSignature ^ 1)
    let afterBad = try await read()
    try require(
      afterBad.packageSignature == original.packageSignature && afterBad.config == afterGood.config,
      "Bad-signature write changed custom config"
    )
  }
}
