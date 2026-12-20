import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/RideDropoutGrace.kt `RIDE_DROPOUT_GRACE_MS`
public let RIDE_DROPOUT_GRACE_MS: Int64 = 120_000

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/RideDropoutGrace.kt `RideDropoutGrace`
@MainActor
public final class RideDropoutGrace {
  private let scheduler: Scheduler
  private let nowMs: () -> Int64
  private let onGraceExpired: () -> Void
  private let onDemandChanged: () -> Void
  private let graceMs: Int64
  private var handle: Cancellable?

  public private(set) var linkLostAtMs: Int64?

  public init(
    scheduler: Scheduler,
    nowMs: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) },
    graceMs: Int64 = RIDE_DROPOUT_GRACE_MS,
    onGraceExpired: @escaping () -> Void,
    onDemandChanged: @escaping () -> Void
  ) {
    self.scheduler = scheduler
    self.nowMs = nowMs
    self.graceMs = graceMs
    self.onGraceExpired = onGraceExpired
    self.onDemandChanged = onDemandChanged
  }

  public func isRidingThroughDropout(atMs: Int64? = nil) -> Bool {
    guard let lostAt = linkLostAtMs else { return true }
    return (atMs ?? nowMs()) - lostAt < graceMs
  }

  public func setLinkLost(_ lost: Bool) {
    guard lost else {
      guard linkLostAtMs != nil else { return }
      handle?.cancel()
      handle = nil
      linkLostAtMs = nil
      onDemandChanged()
      return
    }
    guard linkLostAtMs == nil else { return }
    linkLostAtMs = nowMs()
    handle?.cancel()
    handle = scheduler.postDelayed(graceMs) { [weak self] in
      guard let self else { return }
      self.handle = nil
      self.onGraceExpired()
      self.onDemandChanged()
    }
    onDemandChanged()
  }

  public func clear() {
    linkLostAtMs = nil
    handle?.cancel()
    handle = nil
  }
}
