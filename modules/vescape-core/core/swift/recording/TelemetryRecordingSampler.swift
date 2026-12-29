import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/TelemetryRecordingSampler.kt `TelemetryAdmission`
public enum TelemetryAdmission: Equatable, Sendable {
  case skip
  case persist
  case persistAfterGap(gapMs: Int64)
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/TelemetryRecordingSampler.kt `TelemetryRecordingSampler`
public final class TelemetryRecordingSampler {
  public static let minPersistIntervalMs: Int64 = 500
  public static let gapBoundaryMs: Int64 = 90_000

  private let lock = NSLock()
  private var lastPersistedAtMs: Int64?

  public init() {}

  public func admit(capturedAtMs: Int64, force: Bool) -> TelemetryAdmission {
    lock.lock()
    defer { lock.unlock() }
    let sinceKeptMs = lastPersistedAtMs.map { capturedAtMs - $0 }
    if !force, let sinceKeptMs, sinceKeptMs < Self.minPersistIntervalMs { return .skip }
    lastPersistedAtMs = capturedAtMs
    if let sinceKeptMs, sinceKeptMs > Self.gapBoundaryMs { return .persistAfterGap(gapMs: sinceKeptMs) }
    return .persist
  }

  public func reset() {
    lock.lock()
    defer { lock.unlock() }
    lastPersistedAtMs = nil
  }
}
