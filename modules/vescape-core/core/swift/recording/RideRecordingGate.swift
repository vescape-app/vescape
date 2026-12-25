/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/RideRecordingGate.kt `RecordingSpan`
public struct RecordingSpan: Equatable, Sendable {
  public let boardId: String?
  public let startedAtMs: Int64

  public init(boardId: String?, startedAtMs: Int64) {
    self.boardId = boardId
    self.startedAtMs = startedAtMs
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/RideRecordingGate.kt `RideRecordingGate`
public struct RideRecordingGate: Sendable {
  public private(set) var isRecording = false
  public private(set) var boardId: String?
  private var startedAtMs: Int64?
  private var explicitlyStopped = false
  private var boardReadySeen = false
  private var connectionLostMarkerAtMs: Int64?

  public init() {}

  public mutating func beginBoardSession(
    boardId: String?, startRequested: Bool, recordingIntent: StandaloneRecordingIntent = .default
  ) -> Bool {
    let keepRecording = isRecording && self.boardId == boardId
    explicitlyStopped = recordingIntent == .stopped
    boardReadySeen = false
    connectionLostMarkerAtMs = nil
    clear()
    switch recordingIntent {
    case .continue: return true
    case .stopped: return false
    case .default: return startRequested || keepRecording
    }
  }

  public mutating func boardReady(autoRecording: Bool) -> Bool {
    let firstReady = !boardReadySeen
    boardReadySeen = true
    connectionLostMarkerAtMs = nil
    return autoRecording && firstReady && !isRecording && !explicitlyStopped
  }

  public mutating func manualStart() -> Bool {
    explicitlyStopped = false
    return !isRecording
  }

  public mutating func started(boardId: String?, nowMs: Int64) {
    isRecording = true
    self.boardId = boardId
    startedAtMs = nowMs
  }

  public mutating func manualStop() -> RecordingSpan? {
    explicitlyStopped = true
    connectionLostMarkerAtMs = nil
    return stop()
  }

  public mutating func endBoardSession() -> RecordingSpan? {
    boardReadySeen = false
    connectionLostMarkerAtMs = nil
    return stop()
  }

  public mutating func storageFailed() {
    connectionLostMarkerAtMs = nil
    clear()
  }

  public mutating func connectionLostMarkerAt(lastTelemetryAtMs: Int64?) -> Int64? {
    guard isRecording, let lastTelemetryAtMs, lastTelemetryAtMs > 0 else { return nil }
    guard connectionLostMarkerAtMs != lastTelemetryAtMs else { return nil }
    connectionLostMarkerAtMs = lastTelemetryAtMs
    return lastTelemetryAtMs
  }

  private mutating func stop() -> RecordingSpan? {
    let span = isRecording ? startedAtMs.map { RecordingSpan(boardId: boardId, startedAtMs: $0) } : nil
    clear()
    return span
  }

  private mutating func clear() {
    isRecording = false
    startedAtMs = nil
  }
}
