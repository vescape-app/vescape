import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/BoardLinkCue.kt `BoardLinkCue`
enum BoardLinkCue: String {
  case on
  case off
  case ready

  var appCue: String { rawValue }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardLinkCues.kt `BoardLinkCues`
struct BoardLinkCues {
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardLinkCues.kt `PARKED_OFF_DELAY_MS`
  static let parkedOffDelayMs: Int64 = 30_000
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardLinkCues.kt `RECENTLY_ENGAGED_MS`
  static let recentlyEngagedMs: Int64 = 30_000

  private var toldUp = false
  private var lastEngagedAtMs: Int64?
  private var silentLoss = false
  private var parkedOffUsed = false

  private(set) var parkedOffDueAtMs: Int64?

  mutating func ready() -> BoardLinkCue? {
    parkedOffDueAtMs = nil
    guard !toldUp else { return nil }
    toldUp = true
    silentLoss = parkedOffUsed
    return parkedOffUsed ? nil : .on
  }

  mutating func lost(nowMs: Int64) -> BoardLinkCue? {
    guard toldUp else { return nil }
    if let lastEngagedAtMs, nowMs - lastEngagedAtMs < Self.recentlyEngagedMs {
      parkedOffDueAtMs = nil
      return toldDown()
    }
    silentLoss = true
    if !parkedOffUsed, parkedOffDueAtMs == nil { parkedOffDueAtMs = nowMs + Self.parkedOffDelayMs }
    return nil
  }

  mutating func parkedOffDue(nowMs: Int64) -> BoardLinkCue? {
    guard let dueAtMs = parkedOffDueAtMs, nowMs >= dueAtMs else { return nil }
    parkedOffDueAtMs = nil
    parkedOffUsed = true
    return toldDown()
  }

  mutating func sample(engaged: Bool, nowMs: Int64) -> BoardLinkCue? {
    guard engaged else { return nil }
    lastEngagedAtMs = nowMs
    parkedOffUsed = false
    guard toldUp, silentLoss else { return nil }
    silentLoss = false
    return .ready
  }

  mutating func failed() -> BoardLinkCue? {
    parkedOffDueAtMs = nil
    return toldUp && !parkedOffUsed ? toldDown() : nil
  }

  private mutating func toldDown() -> BoardLinkCue {
    toldUp = false
    silentLoss = false
    return .off
  }
}
