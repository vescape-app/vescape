import Foundation
import XCTest
@testable import VescapeCore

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
    try TestFailure.check(!cases.isEmpty, "No firmware pairs configured")
    for pair in cases {
      let start = ContinuousClock.now
      let deadline = start.advanced(by: .seconds(15))
      do {
        try await withThrowingTaskGroup(of: Void.self) { group in
          group.addTask { try await Self.checkPair(pair) }
          group.addTask {
            try await ContinuousClock().sleep(until: deadline)
            throw TestFailure("Firmware pair exceeded its 15 s deadline")
          }
          defer { group.cancelAll() }
          _ = try await group.next()
        }
        let finished = ContinuousClock.now
        try TestFailure.check(finished < deadline, "Firmware pair exceeded its 15 s deadline")
        let elapsed = start.duration(to: finished).components
        let seconds = Double(elapsed.seconds) + Double(elapsed.attoseconds) / 1e18
        try writeTestResult(pair.resultPath, seconds: seconds)
      } catch {
        let message = (error as? RefloatConfigSchemaException)?.message
          ?? (error as? RefloatConfigEncodeException)?.message
          ?? error.localizedDescription
        XCTFail("\(pair.label): \(message)")
      }
    }
  }

  private static func checkPair(_ pair: FirmwareProtocolCase) async throws {
    let board = HubBoardLink(socketUrl: pair.socketUrl)
    defer { board.close() }
    try await withTaskCancellationHandler {
      try await board.connect()
      try await checkHandshake(board, firmware: pair.firmware, refloat: pair.refloat)
      try await checkMotorConfig(board, firmware: pair.firmware)
      try await checkTelemetry(board, pitchDeg: pair.pitchDeg)
      let schema = try await board.readSchema()
      try await checkConfigWrites(board, schema: schema, firmware: pair.firmware)
      var request = URLRequest(url: pair.stateUrl)
      request.timeoutInterval = 5
      let (data, response) = try await URLSession.shared.data(for: request)
      try TestFailure.check((response as? HTTPURLResponse)?.statusCode == 200, "Could not read Virtual Board state")
      let state = try JSONDecoder().decode(BoardState.self, from: data)
      try TestFailure.check(
        state.board.backend.kind == "emulated" && state.board.backend.lastConfigWrite == "rejected",
        "Expected firmware to reject bad signature, got \(state.board.backend.lastConfigWrite ?? "nil")"
      )
    } onCancel: {
      board.close()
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

  private static func checkHandshake(_ board: HubBoardLink, firmware: String, refloat: String) async throws {
    let fw = try await board.request([UInt8(COMM_FW_VERSION)], label: "FW_VERSION")
    guard let version = parseFwVersion(payload: fw) else { throw TestFailure("Missing VESC version") }
    if !firmware.isEmpty {
      try TestFailure.check(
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
    let infoV1 = try TestFailure.decoded(RefloatConfigProtocol.parseGetInfoResponse(v1))
    let infoV2 = try TestFailure.decoded(RefloatConfigProtocol.parseGetInfoResponse(v2))
    guard let baseV2 = RefloatConfigProtocol.normalizeBaseVersion(infoV2.version) else {
      throw TestFailure("Invalid Refloat INFO v2 version \(infoV2.version)")
    }
    let parts = baseV2.split(separator: ".")
    try TestFailure.check(parts.count == 3 && v2.count > 3 && v2[3] == 2, "Expected Refloat INFO v2, got \(infoV2.version)")
    try TestFailure.check(
      infoV1.version == "Float/Refloat \(parts.prefix(2).joined(separator: "."))",
      "Unexpected Refloat INFO v1 version \(infoV1.version)"
    )
    if !refloat.isEmpty {
      try TestFailure.check(baseV2 == refloat, "Expected Refloat \(refloat), got \(infoV2.version)")
    }
  }

  private static func checkMotorConfig(_ board: HubBoardLink, firmware: String) async throws {
    let reply = try await board.request([UInt8(COMM_GET_MCCONF)], label: "GET_MCCONF")
    switch McconfDecoder.decode(Array(reply.dropFirst())) {
    case .decoded(_, let layout, let values):
      if !firmware.isEmpty {
        let expected = "release_" + firmware.replacingOccurrences(of: ".", with: "_")
        try TestFailure.check(layout == expected, "Expected MCCONF layout \(expected), got \(layout)")
      }
      try TestFailure.check(!values.isEmpty && values.values.allSatisfy(\.isFinite), "Invalid MCCONF values")
    case .unknownSignature(let signature, let byteCount):
      throw TestFailure("Unknown MCCONF signature \(signature) (\(byteCount) bytes)")
    case .malformed(let reason):
      throw TestFailure("Invalid MCCONF: \(reason)")
    }
  }

  private static func checkTelemetry(_ board: HubBoardLink, pitchDeg: Double) async throws {
    let request = RefloatConfigProtocol.buildGetAllData(transport: .direct, version: 3)
    let reply = try await board.request(request, label: "ALLDATA mode 3")
    guard reply.count >= 55, reply[3] == 3,
      let value = parseRefloatGetAllData(payload: reply, avgLatency: nil, packetAt: 0, pullRateHz: nil)
    else { throw TestFailure("Could not decode ALLDATA mode 3") }
    try TestFailure.check(abs(value.pitch - pitchDeg) <= 0.1, "ALLDATA pitch \(value.pitch), expected \(pitchDeg)")
    try TestFailure.check(value.batteryVoltage > 0 && value.totalOdometer != nil, "Missing ALLDATA voltage or total odometer")
  }

  private static func checkConfigWrites(
    _ board: HubBoardLink, schema: RefloatConfigSchema, firmware: String
  ) async throws {
    let original = try await board.readConfig()
    let schemaBytes = schema.fields.last.map { $0.offset + $0.type.byteSize }
    try TestFailure.check(original.config.count == schemaBytes, "Custom config byte count disagrees with confxml schema")
    let values = RefloatConfigFieldDecoder.decodeFieldMap(schema: schema, rawConfig: original.config)
    guard values.count == schema.fields.count, let kp = values["kp"] as? Double else {
      throw TestFailure("Could not decode custom config fields")
    }
    let updated = try RefloatConfigEncoder.encode(
      schema: schema, rawConfig: original.config, fields: ["kp": kp + 0.35], overlay: .empty
    )
    try TestFailure.check(updated != original.config, "Expected a change to the kp wire value")
    try await board.writeConfig(updated, signature: original.packageSignature)
    let afterGood = try await board.readConfig()
    try TestFailure.check(afterGood.packageSignature == original.packageSignature, "Custom config signature changed after write")
    if case .failure(let reason) = RefloatConfigWriteVerifier.verify(
      schema: schema, written: updated, readBack: afterGood.config
    ) {
      throw TestFailure(reason)
    }
    let acksRejectedWrites = firmware.split(separator: ".").first.flatMap { Int($0) }.map { $0 < 8 } ?? true
    if acksRejectedWrites {
      try await board.writeConfig(original.config, signature: original.packageSignature ^ 1)
    } else {
      try await board.sendConfig(original.config, signature: original.packageSignature ^ 1)
    }
    let afterBad = try await board.readConfig()
    try TestFailure.check(
      afterBad.packageSignature == original.packageSignature && afterBad.config == afterGood.config,
      "Bad-signature write changed custom config"
    )
  }
}
