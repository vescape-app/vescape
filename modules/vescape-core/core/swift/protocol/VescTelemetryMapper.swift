/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/VescTelemetryMapper.kt `TELEMETRY_LOCATION_MAX_AGE_MS`
public let TELEMETRY_LOCATION_MAX_AGE_MS: Int64 = 10_000

extension TelemetryLocationCapture {
  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/VescTelemetryMapper.kt `freshEnoughToRecord`
  public func freshEnoughToRecord(capturedAtMs: Int64) -> Bool {
    capturedAtMs - timestamp <= TELEMETRY_LOCATION_MAX_AGE_MS
  }
}

extension RefloatTelemetry {
  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/VescTelemetryMapper.kt `toCapture`
  /// @platform-diff Android reads the GPS fix attached to the frame; iOS takes it as an argument.
  public func toCapture(
    boardId: String?, canId: Int?, elapsedRealtimeMs: Int64, location: TelemetryLocationCapture?
  ) -> TelemetryCapture {
    TelemetryCapture(
      capturedAtMs: lastPacketAt,
      elapsedRealtimeMs: elapsedRealtimeMs,
      boardId: boardId,
      canId: canId,
      telemetry: self,
      location: location.flatMap {
        $0.precise && $0.freshEnoughToRecord(capturedAtMs: lastPacketAt) ? $0 : nil
      }
    )
  }
}
