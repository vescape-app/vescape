import VescapeCore
import Foundation
@testable import VescapeNative

struct ConfigReplayRoutingResult {
  let values: BoardConfigValues?
  let telemetryCountDuringInFlight: Int
  let lightsDuringInFlight: [BoardLightsState]
}

private final class ReplayConfigPort: ConfigRWControllerPort {
  var value: BoardConfigValues?

  func connection() -> ConfigConnectionSnapshot {
    ConfigConnectionSnapshot(
      phase: .connected,
      appBoardId: "replay",
      transport: .direct,
      fwVersion: nil,
      refloatVersion: "Refloat 3.0.7",
      refloatBaseVersion: nil,
      linkIntegrity: .trusted,
      boardConfigValues: nil,
      rideState: BoardRideState(state: 0, switchState: 0, receivedAtMs: Int64(Date().timeIntervalSince1970 * 1000))
    )
  }

  func isPollingActive() -> Bool { false }
  func stopPolling() {}
  func startPolling() {}
  func sendPayload(_ payload: [UInt8], tag: String?) -> Bool { true }
  func captureDiagnostic(_ name: String, properties: [String: Any?]) {}
  func loadProfile(_ profileId: String) throws -> [String: Any?]? { nil }
  func onBoardConfigValues(
    _ values: BoardConfigValues,
    origin: BoardConfigOperationOrigin,
    onPersisted: (() -> Void)?
  ) {
    value = values
    onPersisted?()
  }
  func demoteWriteBase() {}
}

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/replay/ConfigReplayHarness.kt
enum ConfigReplayHarness {
  static func decodeBoardConfigValues(_ jsonl: String) -> BoardConfigValues? {
    replayRouting(jsonl).values
  }

  static func replayRouting(
    _ jsonl: String,
    injectedDuringInFlight: [[UInt8]] = []
  ) -> ConfigReplayRoutingResult {
    let port = ReplayConfigPort()
    let controller = ConfigRWController(port: port)
    controller.consumeRead(onSuccess: { _ in }, onError: { _, _ in })

    var telemetryCount = 0
    var lights: [BoardLightsState] = []

    func route(_ packet: [UInt8], atMs: Int64) {
      let wasInFlight = controller.isInFlight
      if controller.onPayload(packet) { return }
      guard wasInFlight else { return }
      if let state = parseLightsControlResponse(packet) {
        lights.append(state)
        return
      }
      if parseRefloatGetAllData(payload: packet, avgLatency: nil, packetAt: atMs, pullRateHz: nil) != nil {
        telemetryCount += 1
      }
    }

    var injected = false
    let reassembler = VescPacketReassembler()
    outer: for chunk in ReplayChunkDecoder.rxChunks(jsonl) {
      for packet in reassembler.feed(chunk.bytes) {
        if port.value != nil { break outer }
        route(packet, atMs: chunk.t)
        if !injected && controller.isInFlight {
          injected = true
          for extra in injectedDuringInFlight { route(extra, atMs: chunk.t) }
        }
      }
    }
    return ConfigReplayRoutingResult(
      values: port.value,
      telemetryCountDuringInFlight: telemetryCount,
      lightsDuringInFlight: lights
    )
  }
}
