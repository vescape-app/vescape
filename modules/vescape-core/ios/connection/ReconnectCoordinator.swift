import Foundation
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/reconnect/ReconnectScheduler.kt
/// @platform-diff iOS relies on CoreBluetooth persistent connect with periodic rescan windows and
/// failure retry backoff instead of Android's discrete backoff-then-scan scheduler.
@MainActor
internal final class ReconnectCoordinator {
  private let scheduler: Scheduler
  private let isCurrentSession: (BoardSession) -> Bool
  private let appForeground: () -> Bool
  private let setRescanning: (Bool) -> Void
  private let connectTransport: (String) -> Void
  private let disconnectTransport: () -> Void
  private let reconnectTransport: () -> Void
  private let startReconnectScan: () -> Void
  private let stopReconnectScan: () -> Void

  private(set) var isReconnecting = false
  private(set) var rescanAttempt = 0
  private(set) var failureRetryAttempt = 0
  private var failureRetry: Cancellable?
  private var rescanTimer: Cancellable?

  var hasPendingFailureRetry: Bool { failureRetry != nil }
  var connectAttempt: Int { failureRetryAttempt + 1 }

  init(
    scheduler: Scheduler,
    isCurrentSession: @escaping (BoardSession) -> Bool,
    appForeground: @escaping () -> Bool,
    setRescanning: @escaping (Bool) -> Void,
    connectTransport: @escaping (String) -> Void,
    disconnectTransport: @escaping () -> Void,
    reconnectTransport: @escaping () -> Void,
    startReconnectScan: @escaping () -> Void,
    stopReconnectScan: @escaping () -> Void
  ) {
    self.scheduler = scheduler
    self.isCurrentSession = isCurrentSession
    self.appForeground = appForeground
    self.setRescanning = setRescanning
    self.connectTransport = connectTransport
    self.disconnectTransport = disconnectTransport
    self.reconnectTransport = reconnectTransport
    self.startReconnectScan = startReconnectScan
    self.stopReconnectScan = stopReconnectScan
  }

  func resetSession() {
    failureRetryAttempt = 0
    stop()
  }

  func resetFailureAttempts() {
    failureRetryAttempt = 0
  }

  func nextFailureRetryDelayMs() -> Int {
    failureRetryAttempt = min(failureRetryAttempt + 1, ReconnectPolicy.slowAfterAttempts + 1)
    return ReconnectPolicy.failureRetryDelayMs(
      attempt: failureRetryAttempt,
      appForeground: appForeground()
    )
  }

  func begin(
    session: BoardSession?,
    deviceId: String,
    restartTransport: Bool,
    retryDelayMs: Int
  ) {
    failureRetry?.cancel()
    failureRetry = nil
    rescanTimer?.cancel()
    rescanTimer = nil
    isReconnecting = true
    rescanAttempt = 0

    if retryDelayMs > 0, let session {
      disconnectTransport()
      failureRetry = scheduler.postDelayedForSession(
        session,
        delayMs: Int64(retryDelayMs),
        isCurrent: isCurrentSession
      ) { [weak self] session in
        guard let self else { return }
        self.failureRetry = nil
        self.connectTransport(deviceId)
        self.scheduleRescanCycle(session: session)
      }
      return
    }

    if restartTransport {
      disconnectTransport()
      connectTransport(deviceId)
    } else {
      reconnectTransport()
    }
    if let session { scheduleRescanCycle(session: session) }
  }

  func stop() {
    failureRetry?.cancel()
    failureRetry = nil
    rescanTimer?.cancel()
    rescanTimer = nil
    guard isReconnecting else { return }
    isReconnecting = false
    rescanAttempt = 0
    stopReconnectScan()
  }

  private func scheduleRescanCycle(session: BoardSession) {
    guard isReconnecting, isCurrentSession(session), session.isActive else { return }
    rescanAttempt += 1
    setRescanning(true)
    startReconnectScan()
    rescanTimer = scheduler.postDelayedForSession(
      session,
      delayMs: Int64(ReconnectPolicy.rescanWindowMs),
      isCurrent: isCurrentSession
    ) { [weak self] session in
      guard let self, self.isReconnecting else { return }
      self.stopReconnectScan()
      self.setRescanning(false)
      let idleMs = ReconnectPolicy.rescanIdleMs(
        attempt: self.rescanAttempt,
        appForeground: self.appForeground()
      )
      self.rescanTimer = self.scheduler.postDelayedForSession(
        session,
        delayMs: Int64(idleMs),
        isCurrent: self.isCurrentSession
      ) { [weak self] session in
        self?.scheduleRescanCycle(session: session)
      }
    }
  }
}
