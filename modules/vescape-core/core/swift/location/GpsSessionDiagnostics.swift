import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/location/GpsSessionDiagnostics.kt `GpsSessionSummary`
public struct GpsSessionSummary: Equatable, Sendable {
  public let fixCount: Int
  public let preciseFixCount: Int
  public let firstFixDelayMs: Int64?
  public let firstPreciseFixDelayMs: Int64?
  public let lastFixAgeMs: Int64?
  public let durationMs: Int64

  public init(
    fixCount: Int,
    preciseFixCount: Int,
    firstFixDelayMs: Int64?,
    firstPreciseFixDelayMs: Int64?,
    lastFixAgeMs: Int64?,
    durationMs: Int64
  ) {
    self.fixCount = fixCount
    self.preciseFixCount = preciseFixCount
    self.firstFixDelayMs = firstFixDelayMs
    self.firstPreciseFixDelayMs = firstPreciseFixDelayMs
    self.lastFixAgeMs = lastFixAgeMs
    self.durationMs = durationMs
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/location/GpsSessionDiagnostics.kt `GpsSessionDiagnostics`
@MainActor
public final class GpsSessionDiagnostics {
  private var startedAtMs: Int64?
  private var fixCount = 0
  private var preciseFixCount = 0
  private var firstFixAtMs: Int64?
  private var firstPreciseFixAtMs: Int64?
  private var lastFixAtMs: Int64?

  public var isActive: Bool { startedAtMs != nil }

  public init() {}

  public func begin(atMs: Int64) {
    startedAtMs = atMs
    fixCount = 0
    preciseFixCount = 0
    firstFixAtMs = nil
    firstPreciseFixAtMs = nil
    lastFixAtMs = nil
  }

  public func recordFix(precise: Bool, atMs: Int64) {
    guard startedAtMs != nil else { return }
    fixCount += 1
    if firstFixAtMs == nil { firstFixAtMs = atMs }
    lastFixAtMs = atMs
    if precise {
      preciseFixCount += 1
      if firstPreciseFixAtMs == nil { firstPreciseFixAtMs = atMs }
    }
  }

  public func finish(endedAtMs: Int64) -> GpsSessionSummary? {
    guard let started = startedAtMs else { return nil }
    startedAtMs = nil
    return GpsSessionSummary(
      fixCount: fixCount,
      preciseFixCount: preciseFixCount,
      firstFixDelayMs: firstFixAtMs.map { $0 - started },
      firstPreciseFixDelayMs: firstPreciseFixAtMs.map { $0 - started },
      lastFixAgeMs: lastFixAtMs.map { endedAtMs - $0 },
      durationMs: endedAtMs - started
    )
  }
}
