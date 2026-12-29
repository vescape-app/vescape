/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/TelemetryCapture.kt `TelemetryCapture`
/// @platform-diff iOS keeps the decoded frame whole; Android copies the recorded fields, because its
/// frame also carries the unfiltered GPS fix.
public struct TelemetryCapture {
  public let capturedAtMs: Int64
  public let elapsedRealtimeMs: Int64
  public let boardId: String?
  public let canId: Int?
  public let telemetry: RefloatTelemetry
  public let location: TelemetryLocationCapture?

  public init(
    capturedAtMs: Int64, elapsedRealtimeMs: Int64, boardId: String?, canId: Int?, telemetry: RefloatTelemetry,
    location: TelemetryLocationCapture?
  ) {
    self.capturedAtMs = capturedAtMs
    self.elapsedRealtimeMs = elapsedRealtimeMs
    self.boardId = boardId
    self.canId = canId
    self.telemetry = telemetry
    self.location = location
  }
}
