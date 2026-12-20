import Foundation

public let LIGHTS_CONFIG_ECHO_TIMEOUT_MS: Int64 = 2_000

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/lights/LegacyLightsConfigGate.kt
@MainActor
public final class LegacyLightsConfigGate {
  private let scheduler: Scheduler
  private let onEchoTimeout: () -> Void
  private let timeoutMs: Int64
  private var timeoutHandle: Cancellable?

  public private(set) var isEchoPending = false

  public init(
    scheduler: Scheduler,
    timeoutMs: Int64 = LIGHTS_CONFIG_ECHO_TIMEOUT_MS,
    onEchoTimeout: @escaping () -> Void
  ) {
    self.scheduler = scheduler
    self.timeoutMs = timeoutMs
    self.onEchoTimeout = onEchoTimeout
  }

  public func canSendLights(refloatBaseVersion: String?, configWriteInFlight: Bool) -> Bool {
    !(lightsCommandChangesBoardConfig(refloatBaseVersion) && configWriteInFlight)
  }

  public func onLightsCommandSent(refloatBaseVersion: String?) {
    guard lightsCommandChangesBoardConfig(refloatBaseVersion) else { return }
    timeoutHandle?.cancel()
    isEchoPending = true
    timeoutHandle = scheduler.postDelayed(timeoutMs) { [weak self] in
      guard let self else { return }
      self.timeoutHandle = nil
      self.isEchoPending = false
      self.onEchoTimeout()
    }
  }

  public func onLightsEchoReceived() {
    timeoutHandle?.cancel()
    timeoutHandle = nil
    isEchoPending = false
  }

  public func reset() {
    timeoutHandle?.cancel()
    timeoutHandle = nil
    isEchoPending = false
  }
}
