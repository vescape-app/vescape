import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/lights/BoardLightsCoordinator.kt `BoardLightsCoordinator`
@MainActor
public final class BoardLightsCoordinator {
  private let legacyGate: LegacyLightsConfigGate
  private let onLightsChanged: (BoardLightsState?) -> Void

  public private(set) var state: BoardLightsState?

  public var isEchoPending: Bool { legacyGate.isEchoPending }

  public init(
    scheduler: Scheduler,
    echoTimeoutMs: Int64 = LIGHTS_CONFIG_ECHO_TIMEOUT_MS,
    onEchoTimeout: @escaping () -> Void,
    onLightsChanged: @escaping (BoardLightsState?) -> Void
  ) {
    self.legacyGate = LegacyLightsConfigGate(
      scheduler: scheduler,
      timeoutMs: echoTimeoutMs,
      onEchoTimeout: onEchoTimeout
    )
    self.onLightsChanged = onLightsChanged
  }

  public func generation(refloatBaseVersion: String?) -> BoardLightsGeneration {
    BoardLightsGeneration.forBaseVersion(refloatBaseVersion)
  }

  public func setLights(
    enabled: Bool,
    headlightsEnabled: Bool,
    commandsTrusted: Bool,
    transport: BoardTransport?,
    refloatBaseVersion: String?,
    configWriteInFlight: Bool,
    send: ([UInt8]) -> Bool
  ) -> Bool {
    guard commandsTrusted else { return false }
    guard legacyGate.canSendLights(
      refloatBaseVersion: refloatBaseVersion,
      configWriteInFlight: configWriteInFlight
    ) else { return false }
    guard let transport else { return false }
    let payload = buildLightsControlCommand(
      transport: transport,
      generation: generation(refloatBaseVersion: refloatBaseVersion),
      enabled: enabled,
      headlightsEnabled: headlightsEnabled
    )
    let sent = send(payload)
    if sent { legacyGate.onLightsCommandSent(refloatBaseVersion: refloatBaseVersion) }
    return sent
  }

  public func onLightsEcho(
    _ lights: BoardLightsState,
    refloatBaseVersion: String?,
    configWriteInFlight: Bool
  ) -> Bool {
    legacyGate.onLightsEchoReceived()
    state = lights
    onLightsChanged(lights)
    return lightsCommandChangesBoardConfig(refloatBaseVersion) && !configWriteInFlight
  }

  @discardableResult
  public func syncFromConfig(
    refloatBaseVersion: String?,
    ledsOn: Bool?,
    headlightsOn: Bool?
  ) -> Bool {
    if generation(refloatBaseVersion: refloatBaseVersion) == .current, state != nil { return false }
    guard let enabled = ledsOn else { return false }
    let next = BoardLightsState(enabled: enabled, headlightsEnabled: headlightsOn ?? false)
    guard next != state else { return false }
    state = next
    onLightsChanged(next)
    return true
  }

  public func resetGate() {
    legacyGate.reset()
  }

  public func clearState() {
    legacyGate.reset()
    state = nil
    onLightsChanged(nil)
  }
}
