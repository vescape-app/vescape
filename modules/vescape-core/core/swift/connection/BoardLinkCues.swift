import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardLinkCues.kt `BoardLinkCue`
public enum BoardLinkCue: String, Equatable, Sendable {
  case on
  case off
  case ready

  public var appCue: String { rawValue }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardLinkCues.kt `BoardLinkCues`
public struct BoardLinkCues: Sendable {
  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardLinkCues.kt `PARKED_OFF_DELAY_MS`
  public static let parkedOffDelayMs: Int64 = 30_000
  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardLinkCues.kt `RECENTLY_ENGAGED_MS`
  public static let recentlyEngagedMs: Int64 = 30_000

  private var toldUp = false
  private var lastEngagedAtMs: Int64?
  private var silentLoss = false
  private var parkedOffUsed = false

  public private(set) var parkedOffDueAtMs: Int64?

  public init() {}

  public mutating func ready() -> BoardLinkCue? {
    parkedOffDueAtMs = nil
    guard !toldUp else { return nil }
    toldUp = true
    silentLoss = parkedOffUsed
    return parkedOffUsed ? nil : .on
  }

  public mutating func lost(nowMs: Int64) -> BoardLinkCue? {
    guard toldUp else { return nil }
    if let lastEngagedAtMs, nowMs - lastEngagedAtMs < Self.recentlyEngagedMs {
      parkedOffDueAtMs = nil
      return toldDown()
    }
    silentLoss = true
    if !parkedOffUsed, parkedOffDueAtMs == nil { parkedOffDueAtMs = nowMs + Self.parkedOffDelayMs }
    return nil
  }

  public mutating func parkedOffDue(nowMs: Int64) -> BoardLinkCue? {
    guard let dueAtMs = parkedOffDueAtMs, nowMs >= dueAtMs else { return nil }
    parkedOffDueAtMs = nil
    parkedOffUsed = true
    return toldDown()
  }

  public mutating func sample(engaged: Bool, nowMs: Int64) -> BoardLinkCue? {
    guard engaged else { return nil }
    lastEngagedAtMs = nowMs
    parkedOffUsed = false
    guard toldUp, silentLoss else { return nil }
    silentLoss = false
    return .ready
  }

  public mutating func failed() -> BoardLinkCue? {
    parkedOffDueAtMs = nil
    return toldUp && !parkedOffUsed ? toldDown() : nil
  }

  private mutating func toldDown() -> BoardLinkCue {
    toldUp = false
    silentLoss = false
    return .off
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardLinkCues.kt `BoardLinkCueController`
@MainActor
public final class BoardLinkCueController {
  private let scheduler: Scheduler
  private let elapsedMs: () -> Int64
  private let onCue: (BoardLinkCue) -> Void
  private var cues = BoardLinkCues()
  private var parkedOffHandle: Cancellable?

  public init(
    scheduler: Scheduler,
    elapsedMs: @escaping () -> Int64,
    onCue: @escaping (BoardLinkCue) -> Void
  ) {
    self.scheduler = scheduler
    self.elapsedMs = elapsedMs
    self.onCue = onCue
  }

  public func ready() { update { $0.ready() } }

  public func lost() { update { $0.lost(nowMs: elapsedMs()) } }

  public func sample(engaged: Bool) { update { $0.sample(engaged: engaged, nowMs: elapsedMs()) } }

  public func failed() { update { $0.failed() } }

  public func reset() {
    cues = BoardLinkCues()
    scheduleParkedOff()
  }

  private func update(_ decide: (inout BoardLinkCues) -> BoardLinkCue?) {
    let dueAtMs = cues.parkedOffDueAtMs
    let cue = decide(&cues)
    if cues.parkedOffDueAtMs != dueAtMs { scheduleParkedOff() }
    if let cue { onCue(cue) }
  }

  private func scheduleParkedOff() {
    parkedOffHandle?.cancel()
    parkedOffHandle = nil
    guard let dueAtMs = cues.parkedOffDueAtMs else { return }
    parkedOffHandle = scheduler.postDelayed(max(0, dueAtMs - elapsedMs())) { [weak self] in
      guard let self else { return }
      self.parkedOffHandle = nil
      let nowMs = self.elapsedMs()
      self.update { $0.parkedOffDue(nowMs: nowMs) }
      if self.parkedOffHandle == nil { self.scheduleParkedOff() }
    }
  }
}
