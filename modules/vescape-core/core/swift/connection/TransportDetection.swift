import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/TransportDetection.kt
public enum TransportDetection {
  public struct Probe: Equatable {
    public let transport: BoardTransport
    public let confirmed: Bool
    public let hasBms: Bool
    public let vescFirmwareVersion: String?
    public let refloatVersion: String?
    public let refloatBaseVersion: String?
    public let controllerId: String?

    public init(
      transport: BoardTransport,
      confirmed: Bool,
      hasBms: Bool = false,
      vescFirmwareVersion: String? = nil,
      refloatVersion: String? = nil,
      refloatBaseVersion: String? = nil,
      controllerId: String? = nil
    ) {
      self.transport = transport
      self.confirmed = confirmed
      self.hasBms = hasBms
      self.vescFirmwareVersion = vescFirmwareVersion
      self.refloatVersion = refloatVersion
      self.refloatBaseVersion = refloatBaseVersion
      self.controllerId = controllerId
    }
  }

  public struct Candidate: Equatable {
    public let transport: BoardTransport
    public let hasBms: Bool
    public let vescFirmwareVersion: String?
    public let refloatVersion: String?
    public let refloatBaseVersion: String?
    public let controllerId: String?

    public init(
      transport: BoardTransport,
      hasBms: Bool,
      vescFirmwareVersion: String? = nil,
      refloatVersion: String? = nil,
      refloatBaseVersion: String? = nil,
      controllerId: String? = nil
    ) {
      self.transport = transport
      self.hasBms = hasBms
      self.vescFirmwareVersion = vescFirmwareVersion
      self.refloatVersion = refloatVersion
      self.refloatBaseVersion = refloatBaseVersion
      self.controllerId = controllerId
    }
  }

  public enum Outcome: Equatable {
    case resolved(BoardTransport)
    case needsPick([BoardTransport])
    case none
  }

  public struct Result: Equatable {
    public let candidates: [Candidate]
    public let outcome: Outcome

    public var resolvedTransport: BoardTransport? {
      switch outcome {
      case .resolved(let transport): return transport
      case .needsPick, .none: return nil
      }
    }
  }

  public static func candidatesToProbe(_ canPingResponders: [Int]) -> [BoardTransport] {
    var transports: [BoardTransport] = [.direct]
    for canId in Set(canPingResponders).sorted() { transports.append(.can(canId)) }
    return transports
  }

  public static func resolve(_ probes: [Probe]) -> Result {
    let candidates = probes
      .filter { $0.confirmed }
      .map {
        Candidate(
          transport: $0.transport,
          hasBms: $0.hasBms,
          vescFirmwareVersion: $0.vescFirmwareVersion,
          refloatVersion: $0.refloatVersion,
          refloatBaseVersion: $0.refloatBaseVersion,
          controllerId: $0.controllerId
        )
      }
    let transports = candidates.map { $0.transport }
    let outcome: Outcome
    switch transports.count {
    case 0: outcome = .none
    case 1: outcome = .resolved(transports[0])
    default: outcome = .needsPick(transports)
    }
    return Result(candidates: candidates, outcome: outcome)
  }
}
