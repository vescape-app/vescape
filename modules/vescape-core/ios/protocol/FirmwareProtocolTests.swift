import Foundation
import XCTest
@testable import VescapeCore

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

  init(socket: URLSessionWebSocketTask) { self.socket = socket }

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

private struct FirmwareProtocolCase: Decodable {
  let label: String
  let socketUrl: URL
  let stateUrl: URL
  let firmware: String
  let refloat: String
  let pitchDeg: Double
  let resultPath: String
}

// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/protocol/FirmwareProtocolTest.kt
final class FirmwareProtocolTests: XCTestCase {
  func testFirmwarePairs() async throws {
    guard let input = ProcessInfo.processInfo.environment["VESCAPE_FW_PROTOCOL_CASES"] else {
      throw XCTSkip("Run bun run test:fw-protocol to start the Virtual Hub")
    }
    let cases = try JSONDecoder().decode([FirmwareProtocolCase].self, from: Data(input.utf8))
    try require(!cases.isEmpty, "No firmware pairs configured")
    for pair in cases {
      let start = ContinuousClock.now
      let deadline = start.advanced(by: .seconds(15))
      do {
        try await withThrowingTaskGroup(of: Void.self) { group in
          group.addTask { try await Self.checkPair(pair) }
          group.addTask {
            try await ContinuousClock().sleep(until: deadline)
            throw MatrixFailure("Firmware pair exceeded its 15 s deadline")
          }
          defer { group.cancelAll() }
          _ = try await group.next()
        }
        let finished = ContinuousClock.now
        try require(finished < deadline, "Firmware pair exceeded its 15 s deadline")
        let elapsed = start.duration(to: finished).components
        let seconds = Double(elapsed.seconds) + Double(elapsed.attoseconds) / 1e18
        try String(seconds).write(toFile: pair.resultPath, atomically: true, encoding: .utf8)
      } catch {
        let message = (error as? RefloatConfigSchemaException)?.message
          ?? (error as? RefloatConfigEncodeException)?.message
          ?? error.localizedDescription
        XCTFail("\(pair.label): \(message)")
      }
    }
  }

  private static func checkPair(_ pair: FirmwareProtocolCase) async throws {
    let socket = URLSession.shared.webSocketTask(with: pair.socketUrl)
    defer { socket.cancel(with: .normalClosure, reason: nil) }
    try await withTaskCancellationHandler {
      socket.resume()
      let board = BoardConnection(socket: socket)
      try await board.connect()
      try await checkHandshake(board, firmware: pair.firmware, refloat: pair.refloat)
      try await checkMotorConfig(board, firmware: pair.firmware)
      try await checkTelemetry(board, pitchDeg: pair.pitchDeg)
      let schema = try await readSchema(board)
      try await checkConfigWrites(board, schema: schema)
      var request = URLRequest(url: pair.stateUrl)
      request.timeoutInterval = 5
      let (data, response) = try await URLSession.shared.data(for: request)
      try require((response as? HTTPURLResponse)?.statusCode == 200, "Could not read Virtual Board state")
      let state = try JSONDecoder().decode(BoardState.self, from: data)
      try require(
        state.board.backend.kind == "emulated" && state.board.backend.lastConfigWrite == "rejected",
        "Expected firmware to reject bad signature, got \(state.board.backend.lastConfigWrite ?? "nil")"
      )
    } onCancel: {
      socket.cancel()
    }
  }

  private struct BoardState: Decodable {
    struct Board: Decodable {
      struct Backend: Decodable {
        let kind: String
        let lastConfigWrite: String?
      }

      let backend: Backend
    }

    let board: Board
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
    try require(parts.count == 3 && v2.count > 3 && v2[3] == 2, "Expected Refloat INFO v2, got \(infoV2.version)")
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
        chunk.confInd == 0 && chunk.offset == offset && !chunk.chunk.isEmpty
          && chunk.chunk.count == min(length, chunk.totalLength - offset),
        "Invalid confxml slice at \(offset)"
      )
      try require(
        chunk.totalLength > 4 && (offset == 0 || chunk.totalLength == total),
        "Invalid confxml total length"
      )
      total = chunk.totalLength
      blob.append(contentsOf: chunk.chunk)
    } while blob.count < total
    try require(blob.count == total, "Incomplete confxml download")
    try require(
      blob.count >= 6 && blob[4] == 0x78 && VescNumeric.uint16(blob, 4) % 31 == 0,
      "Expected zlib-compressed confxml after the length header"
    )
    let schema = try RefloatConfigSchemaParser.parse(blob)
    try require(schema.rawXml.utf8.count == Int(VescNumeric.uint32(blob, 0)), "Inflated confxml has the wrong length")
    return schema
  }

  private static func checkConfigWrites(_ board: BoardConnection, schema: RefloatConfigSchema) async throws {
    func read() async throws -> RefloatConfigBytes {
      let request = RefloatConfigProtocol.buildGetCustomConfig(transport: .direct, confInd: 0)
      let reply = try await board.request(request, label: "GET_CUSTOM_CONFIG")
      let config = try decoded(RefloatConfigProtocol.parseCustomConfigResponse(reply))
      try require(config.confInd == 0, "Unexpected custom config index")
      return config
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
