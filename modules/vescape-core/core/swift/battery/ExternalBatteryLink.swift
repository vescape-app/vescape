import Foundation

private let setupTimeoutMs: Int64 = 20_000
private let maxMissedReplies = 3
private let firstRetryDelayMs: Int64 = 5_000
private let maxRetryDelayMs: Int64 = 60_000
private let loggedFrames = 60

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
  private let log: ExternalBatteryLog
  private let onChanged: () -> Void

  private var reader: BmsReader?
  private var missedReplies = 0
  private var retryDelayMs = firstRetryDelayMs
  private var connectStartedAtMs: Int64 = 0
  private var loggedFramesLeft = 0
  private var setupTimeout: Cancellable?
  private var replyTimeout: Cancellable?
  private var nextPoll: Cancellable?
  private var retry: Cancellable?

  public init(
    driver: BmsDriver,
    transport: ExternalBatteryTransport,
    scheduler: Scheduler,
    nowMs: @escaping () -> Int64,
    log: @escaping ExternalBatteryLog,
    onChanged: @escaping () -> Void
  ) {
    self.driver = driver
    self.transport = transport
    self.scheduler = scheduler
    self.nowMs = nowMs
    self.log = log
    self.onChanged = onChanged
  }

  public func start() {
    guard phase == .idle || retry != nil else { return }
    loggedFramesLeft = loggedFrames
    retryDelayMs = firstRetryDelayMs
    connect()
  }

  public func stop() {
    guard phase != .idle else { return }
    log("external_battery_stopped", ["phase": phase.rawValue])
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
    logFrame("rx", chunk)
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
      if phase != .live { logLive(voltages) }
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
    connectStartedAtMs = nowMs()
    log("external_battery_connecting", ["message": error.map { "retry after \($0.rawValue)" }])
    setupTimeout = scheduler.postDelayed(setupTimeoutMs) { [weak self] in self?.fail(.timeout) }
    transport.connect(listener: self)
  }

  private func request() {
    guard let payload = reader?.nextRequest() else { return }
    cancelReplyTimeout()
    replyTimeout = scheduler.postDelayed(driver.replyTimeoutMs) { [weak self] in self?.onReplyMissed() }
    logFrame("tx", payload)
    transport.write(payload)
  }

  private func onReplyMissed() {
    missedReplies += 1
    if phase == .live { loggedFramesLeft = loggedFrames }
    log(
      "external_battery_reply_missed",
      ["phase": phase.rawValue, "message": "\(missedReplies) of \(maxMissedReplies)"])
    if missedReplies >= maxMissedReplies { fail(.timeout) } else { request() }
  }

  private func fail(_ error: ExternalBatteryError) {
    log(
      "external_battery_failed",
      [
        "message": error.rawValue,
        "phase": phase.rawValue,
        "setup_complete": setupTimeout == nil,
        "subscribed": reader != nil,
        "after_ms": nowMs() - connectStartedAtMs,
        "retry_in_ms": retryDelayMs,
      ])
    if phase == .live { loggedFramesLeft = loggedFrames }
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

  private func logFrame(_ direction: String, _ bytes: [UInt8]) {
    guard loggedFramesLeft > 0 else { return }
    loggedFramesLeft -= 1
    log(
      "external_battery_frame",
      ["phase": direction, "message": logHex(bytes), "length": bytes.count])
  }

  private func logLive(_ voltages: [Double]) {
    log(
      "external_battery_live",
      [
        "message": "\(voltages.count) cells",
        "cell_voltages": voltages.map { String($0) }.joined(separator: " "),
        "after_ms": nowMs() - connectStartedAtMs,
      ])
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
