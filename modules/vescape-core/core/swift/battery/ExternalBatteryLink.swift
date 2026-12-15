import Foundation

private let setupTimeoutMs: Int64 = 20_000
private let maxMissedReplies = 3
private let firstRetryDelayMs: Int64 = 5_000
private let maxRetryDelayMs: Int64 = 60_000

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/battery/ExternalBatteryLink.kt `ExternalBatteryPhase`
/// @parity /modules/vescape-core/src/index.ts `ExternalBatteryPhase`
public enum ExternalBatteryPhase: String, Sendable {
  case idle
  case connecting
  case live
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/battery/ExternalBatteryLink.kt `ExternalBatteryError`
/// @parity /modules/vescape-core/src/index.ts `ExternalBatteryError`
public enum ExternalBatteryError: String, Sendable {
  case bluetoothUnavailable = "bluetooth-unavailable"
  case connectFailed = "connect-failed"
  case disconnected
  case profileMissing = "profile-missing"
  case timeout
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/battery/ExternalBatteryLink.kt `ExternalBatteryTransportListener`
public protocol ExternalBatteryTransportListener: AnyObject {
  func onTransportReady()
  func onTransportBytes(_ chunk: [UInt8])
  func onTransportClosed(_ error: ExternalBatteryError)
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/battery/ExternalBatteryLink.kt `ExternalBatteryTransport`
public protocol ExternalBatteryTransport: AnyObject {
  func connect(listener: ExternalBatteryTransportListener)
  func write(_ payload: [UInt8])
  func disconnect()
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/battery/ExternalBatteryLink.kt `ExternalBatteryLink`
public final class ExternalBatteryLink: ExternalBatteryTransportListener {
  public private(set) var phase: ExternalBatteryPhase = .idle
  public private(set) var error: ExternalBatteryError?
  public private(set) var reading: BatteryReading?

  private let driver: BmsDriver
  private let transport: ExternalBatteryTransport
  private let scheduler: Scheduler
  private let nowMs: () -> Int64
  private let onChanged: () -> Void

  private var reader: BmsReader?
  private var missedReplies = 0
  private var retryDelayMs = firstRetryDelayMs
  private var setupTimeout: Cancellable?
  private var replyTimeout: Cancellable?
  private var nextPoll: Cancellable?
  private var retry: Cancellable?

  public init(
    driver: BmsDriver,
    transport: ExternalBatteryTransport,
    scheduler: Scheduler,
    nowMs: @escaping () -> Int64,
    onChanged: @escaping () -> Void
  ) {
    self.driver = driver
    self.transport = transport
    self.scheduler = scheduler
    self.nowMs = nowMs
    self.onChanged = onChanged
  }

  public func start() {
    guard phase == .idle || retry != nil else { return }
    retryDelayMs = firstRetryDelayMs
    connect()
  }

  public func stop() {
    guard phase != .idle else { return }
    release()
    publish(.idle, nil)
  }

  public func onTransportReady() {
    guard phase == .connecting, retry == nil else { return }
    reader = driver.newReader()
    missedReplies = 0
    request()
  }

  public func onTransportBytes(_ chunk: [UInt8]) {
    guard let reply = reader?.receive(chunk) else { return }
    switch reply {
    case .requestNext:
      missedReplies = 0
      request()
    case .cells(let voltages):
      cancelReplyTimeout()
      setupTimeout?.cancel()
      setupTimeout = nil
      missedReplies = 0
      retryDelayMs = firstRetryDelayMs
      reading = BatteryReading(capturedAtMs: nowMs(), cellVoltages: voltages)
      nextPoll?.cancel()
      nextPoll = scheduler.postDelayed(driver.pollIntervalMs) { [weak self] in self?.request() }
      phase = .live
      error = nil
      onChanged()
    }
  }

  public func onTransportClosed(_ error: ExternalBatteryError) {
    guard phase != .idle, retry == nil else { return }
    fail(error)
  }

  private func connect() {
    release()
    publish(.connecting, error)
    setupTimeout = scheduler.postDelayed(setupTimeoutMs) { [weak self] in self?.fail(.timeout) }
    transport.connect(listener: self)
  }

  private func request() {
    guard let payload = reader?.nextRequest() else { return }
    cancelReplyTimeout()
    replyTimeout = scheduler.postDelayed(driver.replyTimeoutMs) { [weak self] in self?.onReplyMissed() }
    transport.write(payload)
  }

  private func onReplyMissed() {
    missedReplies += 1
    if missedReplies >= maxMissedReplies { fail(.timeout) } else { request() }
  }

  private func fail(_ error: ExternalBatteryError) {
    release()
    retry = scheduler.postDelayed(retryDelayMs) { [weak self] in self?.connect() }
    retryDelayMs = min(retryDelayMs * 2, maxRetryDelayMs)
    publish(.connecting, error)
  }

  private func release() {
    setupTimeout?.cancel()
    setupTimeout = nil
    cancelReplyTimeout()
    nextPoll?.cancel()
    nextPoll = nil
    retry?.cancel()
    retry = nil
    reader = nil
    transport.disconnect()
  }

  private func cancelReplyTimeout() {
    replyTimeout?.cancel()
    replyTimeout = nil
  }

  private func publish(_ phase: ExternalBatteryPhase, _ error: ExternalBatteryError?) {
    guard self.phase != phase || self.error != error else { return }
    self.phase = phase
    self.error = error
    onChanged()
  }
}
