import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/PollingLoop.kt
public final class PollingLoop {
  private let bmsPollIntervalMs: Int64 = 500
  private let scheduler: Scheduler
  private let isCurrentSession: (BoardSession) -> Bool
  private let sendPayload: ([UInt8], BoardSession) -> Bool
  private let nowMs: () -> Int64

  private var pollWork: Cancellable?
  private var safetyWork: Cancellable?
  private var session: BoardSession?
  private var pollPayload: [UInt8] = []
  private var bmsPayload: [UInt8]?
  private var lastPollAt: Int64 = 0
  private var lastBmsPollAt: Int64?
  private var tick: Int64 = 0
  private var smoothedPeriodMs = 0.0
  private var floorMs: Int64 = 0

  public private(set) var isActive = false

  public init(
    scheduler: Scheduler,
    isCurrentSession: @escaping (BoardSession) -> Bool,
    sendPayload: @escaping ([UInt8], BoardSession) -> Bool,
    nowMs: @escaping () -> Int64
  ) {
    self.scheduler = scheduler
    self.isCurrentSession = isCurrentSession
    self.sendPayload = sendPayload
    self.nowMs = nowMs
  }

  public func start(
    session: BoardSession,
    transport: BoardTransport,
    hasBms: Bool,
    pollIntervalMs: Int64
  ) {
    stop()
    self.session = session
    pollPayload = transport.frame([UInt8(COMM_CUSTOM_APP_DATA), UInt8(REFLOAT_MAGIC), UInt8(REFLOAT_GET_ALLDATA), 3])
    bmsPayload = hasBms ? transport.frame([UInt8(COMM_BMS_GET_VALUES)]) : nil
    floorMs = max(0, pollIntervalMs)
    lastPollAt = 0
    lastBmsPollAt = nil
    tick = 0
    smoothedPeriodMs = 0
    isActive = true
    sendNow()
  }

  public func setPollIntervalMs(_ intervalMs: Int64) {
    floorMs = max(0, intervalMs)
  }

  public func stop() {
    isActive = false
    pollWork?.cancel()
    pollWork = nil
    cancelSafety()
    session = nil
  }

  public func onResponse() {
    guard let session, isActive else { return }
    cancelSafety()
    let elapsed = nowMs() - lastPollAt
    let delayMs = max(0, floorMs - elapsed)
    pollWork?.cancel()
    pollWork = scheduler.postDelayedForSession(session, delayMs: delayMs, isCurrent: isCurrentSession) { [weak self] _ in
      self?.pollWork = nil
      self?.sendNow()
    }
  }

  public func measuredRateHz() -> Double? {
    smoothedPeriodMs > 0 ? 1000.0 / smoothedPeriodMs : nil
  }

  public func latency(at now: Int64) -> Int? {
    lastPollAt > 0 ? Int(max(0, now - lastPollAt)) : nil
  }

  private func sendNow() {
    guard let session, isActive, session.isActive, isCurrentSession(session) else { return }
    pollWork = nil
    let now = nowMs()
    if lastPollAt > 0 {
      let delta = Double(now - lastPollAt)
      smoothedPeriodMs = smoothedPeriodMs <= 0 ? delta : smoothedPeriodMs + 0.2 * (delta - smoothedPeriodMs)
    }
    lastPollAt = now
    _ = sendPayload(pollPayload, session)
    if let bmsPayload, lastBmsPollAt.map({ now < $0 || now - $0 >= bmsPollIntervalMs }) ?? true {
      lastBmsPollAt = now
      _ = sendPayload(bmsPayload, session)
    }
    tick += 1
    armSafety(session: session, tick: tick)
  }

  private func armSafety(session: BoardSession, tick: Int64) {
    cancelSafety()
    safetyWork = scheduler.postDelayedForSession(
      session,
      delayMs: max(floorMs * 4, 1000),
      isCurrent: isCurrentSession
    ) { [weak self] _ in
      guard let self, self.isActive, self.tick == tick else { return }
      self.safetyWork = nil
      self.sendNow()
    }
  }

  private func cancelSafety() {
    safetyWork?.cancel()
    safetyWork = nil
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/PollingLoop.kt `pollIntervalMsForHz`
public func pollIntervalMsForHz(_ hz: Int) -> Int64 {
  hz <= 0 ? 0 : 1_000 / Int64(hz)
}
