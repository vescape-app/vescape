import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/faults/VescFaultSessionCoordinator.kt `VescFaultSessionCoordinator`
@MainActor
public final class VescFaultSessionCoordinator {
  public static let faultCodeUnknown = -1
  public static let faultObservationIntervalMs: Int64 = 1_000
  public static let manualFaultLogMaxSpeedKmh = 1.0
  public static let manualFaultLogMaxTelemetryAgeMs: Int64 = 3_000

  private let scheduler: Scheduler
  private let nowMs: () -> Int64
  private var reader: VescFaultLogReader?
  private var tickHandle: Cancellable?
  private var lastDispatchedFaultCode: Int? = faultCodeUnknown
  private var lastFaultDispatchAtMs: Int64 = 0

  public var isReadingFaultLog: Bool { reader != nil }

  public init(
    scheduler: Scheduler,
    nowMs: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }
  ) {
    self.scheduler = scheduler
    self.nowMs = nowMs
  }

  public func resetObservation() {
    lastDispatchedFaultCode = Self.faultCodeUnknown
    lastFaultDispatchAtMs = 0
  }

  public func shouldDispatchFault(code: Int, atMs: Int64? = nil) -> Bool {
    let timestamp = atMs ?? nowMs()
    if lastDispatchedFaultCode == code,
       timestamp - lastFaultDispatchAtMs < Self.faultObservationIntervalMs {
      return false
    }
    lastDispatchedFaultCode = code
    lastFaultDispatchAtMs = timestamp
    return true
  }

  public func shouldDispatchNormal(atMs: Int64? = nil) -> Bool {
    let timestamp = atMs ?? nowMs()
    if lastDispatchedFaultCode == nil,
       timestamp - lastFaultDispatchAtMs < Self.faultObservationIntervalMs {
      return false
    }
    lastDispatchedFaultCode = nil
    lastFaultDispatchAtMs = timestamp
    return true
  }

  public func readFaultLog(
    boardId: String,
    phase: BoardPhase,
    activeBoardId: String?,
    linkIntegrity: LinkIntegrity,
    lastTelemetryAtMs: Int64?,
    speedKmh: Double?,
    session: BoardSession?,
    transport: BoardTransport?,
    isCurrentSession: @escaping (BoardSession) -> Bool,
    sendPayload: ([UInt8], BoardSession) -> Void,
    onSuccess: @escaping (String) -> Void,
    onError: @escaping (String, String) -> Void
  ) {
    guard phase == .connected, activeBoardId == boardId, let session, let transport else {
      onError("VESC_FAULT_LOG_BOARD_NOT_CONNECTED", "Matching Board must be connected")
      return
    }
    guard linkIntegrity == .trusted else {
      onError(
        "VESC_FAULT_LOG_LINK_NOT_TRUSTED",
        "Trusted board link required before reading controller fault log"
      )
      return
    }
    let now = nowMs()
    guard
      let lastTelemetryAtMs,
      (0...Self.manualFaultLogMaxTelemetryAgeMs).contains(now - lastTelemetryAtMs),
      let speedKmh, speedKmh.isFinite, abs(speedKmh) <= Self.manualFaultLogMaxSpeedKmh
    else {
      onError("VESC_FAULT_LOG_BOARD_MOVING", "Stop the Board before reading controller fault log")
      return
    }
    guard reader == nil else {
      onError("VESC_FAULT_LOG_BUSY", "Controller fault log read already in progress")
      return
    }
    let nextReader = VescFaultLogReader(startedAtMs: now, onSuccess: onSuccess, onError: onError)
    reader = nextReader
    sendPayload(buildFaultsTerminalCommand(transport), session)
    scheduleTick(session: session, isCurrentSession: isCurrentSession)
  }

  public func onPrintPayload(_ body: [UInt8], atMs: Int64? = nil) {
    reader?.onPrintChunk(body, atMs: atMs ?? nowMs())
  }

  public func cancelRead() {
    tickHandle?.cancel()
    tickHandle = nil
    reader?.cancel()
    reader = nil
  }

  private func scheduleTick(
    session: BoardSession,
    isCurrentSession: @escaping (BoardSession) -> Bool
  ) {
    tickHandle?.cancel()
    tickHandle = scheduler.postDelayedForSession(
      session,
      delayMs: VescFaultLogReader.tickMs,
      isCurrent: isCurrentSession
    ) { [weak self] session in
      guard let self else { return }
      self.tickHandle = nil
      guard let active = self.reader else { return }
      guard active.poll(self.nowMs()) else {
        self.scheduleTick(session: session, isCurrentSession: isCurrentSession)
        return
      }
      self.reader = nil
    }
  }
}
