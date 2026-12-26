import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/power/BoardPowerOffCoordinator.kt `BoardPowerOffOutcome`
/// @parity /modules/vescape-core/src/index.ts `BoardPowerOffOutcome`
public enum BoardPowerOffOutcome: String, Equatable, Sendable {
  case poweredOff = "powered-off"
  case didNotPowerOff = "did-not-power-off"
  case notConnected = "not-connected"
  case notSupported = "not-supported"
  case notIdle = "not-idle"
  case notTrusted = "not-trusted"
  case busy = "busy"
  case sendFailed = "send-failed"
}

private let powerOffMinVescMajor = 6
private let powerOffMinVescMinor = 5
private let powerOffV7MinVescMajor = 7
public let powerOffMaxAbsErpm = 100
public let powerOffConfirmTimeoutMs: Int64 = 10_000

private let supportedUboxV605Prefixes: [String] = [
  "uboxv2100",
  "uboxsingle100",
  "uboxsingle80",
  "uboxsingle85200",
]

private let supportedHwExact: Set<String> = [
  "60",
  "hd60",
  "hd75",
  "edu",
  "m600",
  "mk8",
  "g300",
  "bm60",
  "bm75",
  "z500",
]

private let supportedHwPrefixes: [String] = [
  "thor300",
  "thor301",
  "thor400",
  "lightning400",
  "littlefocerv4",
  "littlefocer4",
  "60mk",
  "6075",
  "60100",
  "75300mkiv",
  "75300mk4",
  "100250mkiii",
  "100250mk3",
  "str500",
  "stormcore60d",
  "stormcore100d",
  "stormcore100s",
  "mksesc75100v2",
  "mksesc75200v2",
  "mksesc84100hp",
  "mksesc84200hp",
  "mksesc100300hp",
  "flipsky6",
  "classic",
  "duet",
  "maxim",
  "minim",
  "pronto",
  "str365",
  "lunam600",
  "dv6pro",
  "gofocdv6pro",
  "gofocg300",
  "jetfleetf6",
  "bmescbm60",
  "bmescbm75",
  "mbot",
  "unity",
]

private func normalizeHardwareName(_ hwName: String) -> String {
  hwName.lowercased().filter { $0 != " " && $0 != "_" && $0 != "-" }
}

private func parseFwMajorMinor(_ segment: String) -> (Int, Int)? {
  let trimmed = segment.trimmingCharacters(in: .whitespacesAndNewlines)
  guard trimmed.lowercased().hasPrefix("fw ") else { return nil }
  let versionPart = trimmed.dropFirst(3).trimmingCharacters(in: .whitespaces)
  let components = versionPart.split(separator: ".", omittingEmptySubsequences: false)
  guard components.count == 2,
    let major = Int(components[0]),
    let minor = Int(components[1]),
    components[0].allSatisfy(\.isNumber),
    components[1].allSatisfy(\.isNumber)
  else { return nil }
  return (major, minor)
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/power/BoardPowerOffCoordinator.kt `supportsBoardPowerOff`
public func supportsBoardPowerOff(_ vescFirmwareVersion: String?) -> Bool {
  guard let raw = vescFirmwareVersion?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
    return false
  }
  let parts = raw.components(separatedBy: " · ")
  guard let (major, minor) = parseFwMajorMinor(parts[0]) else { return false }
  if major < powerOffMinVescMajor || (major == powerOffMinVescMajor && minor < powerOffMinVescMinor) {
    return false
  }
  guard parts.count >= 2 else { return false }
  let hwName = parts[1].trimmingCharacters(in: .whitespacesAndNewlines)
  guard !hwName.isEmpty else { return false }
  let normalized = normalizeHardwareName(hwName)
  if normalized.hasPrefix("ubox") {
    return major >= powerOffV7MinVescMajor ||
      supportedUboxV605Prefixes.contains { normalized.hasPrefix($0) }
  }
  if normalized.hasPrefix("maximp") { return major >= powerOffV7MinVescMajor }
  if normalized.hasPrefix("ennoid"), normalized.contains("mk8") { return true }
  if supportedHwExact.contains(normalized) { return true }
  return supportedHwPrefixes.contains { normalized.hasPrefix($0) }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/power/BoardPowerOffCoordinator.kt `BoardPowerOffCoordinator`
@MainActor
public final class BoardPowerOffCoordinator {
  private let scheduler: Scheduler
  private let confirmTimeoutMs: Int64
  private var pendingCompletion: ((BoardPowerOffOutcome) -> Void)?
  private var timeoutHandle: Cancellable?

  public init(
    scheduler: Scheduler,
    confirmTimeoutMs: Int64 = powerOffConfirmTimeoutMs
  ) {
    self.scheduler = scheduler
    self.confirmTimeoutMs = confirmTimeoutMs
  }

  public var isPending: Bool {
    pendingCompletion != nil
  }

  public func requestPowerOff(
    phase: BoardPhase,
    firmwareVersion: String?,
    commandsTrusted: Bool,
    transport: BoardTransport?,
    configWriteInFlight: Bool,
    rideState: BoardRideState?,
    erpm: Int?,
    nowMs: Int64,
    send: ([UInt8]) -> Bool,
    onComplete: @escaping (BoardPowerOffOutcome) -> Void
  ) {
    if pendingCompletion != nil {
      onComplete(.busy)
      return
    }
    guard phase == .connected, let transport else {
      onComplete(.notConnected)
      return
    }
    guard supportsBoardPowerOff(firmwareVersion) else {
      onComplete(.notSupported)
      return
    }
    guard commandsTrusted else {
      onComplete(.notTrusted)
      return
    }
    guard !configWriteInFlight else {
      onComplete(.busy)
      return
    }
    let idleBlock = BoardIdleGate.blockReason(rideState, freshSinceMs: BoardIdleGate.freshSinceMs(nowMs))
    guard idleBlock == nil, let erpm, abs(erpm) <= powerOffMaxAbsErpm else {
      onComplete(.notIdle)
      return
    }
    let sent = send(buildShutdownCommand(transport: transport))
    guard sent else {
      onComplete(.sendFailed)
      return
    }
    pendingCompletion = onComplete
    timeoutHandle = scheduler.postDelayed(confirmTimeoutMs) { [weak self] in
      guard let self else { return }
      self.timeoutHandle = nil
      guard let completion = self.pendingCompletion else { return }
      self.pendingCompletion = nil
      completion(.didNotPowerOff)
    }
  }

  @discardableResult
  public func consumeExpectedDisconnect() -> Bool {
    guard let completion = pendingCompletion else { return false }
    pendingCompletion = nil
    timeoutHandle?.cancel()
    timeoutHandle = nil
    completion(.poweredOff)
    return true
  }

  public func cancel(outcome: BoardPowerOffOutcome = .notConnected) {
    timeoutHandle?.cancel()
    timeoutHandle = nil
    guard let completion = pendingCompletion else { return }
    pendingCompletion = nil
    completion(outcome)
  }
}
