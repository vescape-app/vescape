import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/runtime/BoardSession.kt
public final class BoardSession {
  public let id: Int64
  public private(set) var isActive = true
  public private(set) var linkIntegrity: LinkIntegrity = .unknown
  public private(set) var linkIntegrityProbeStarted = false
  public private(set) var linkIntegrityCheckId = 0
  private var observations = LinkIdentity(linkVersion: LinkIdentity.currentLinkVersion)

  public init(id: Int64) {
    self.id = id
  }

  public func invalidate() {
    isActive = false
  }

  public func startLinkIntegrityCheck() -> LinkIntegrity {
    linkIntegrity = .checking
    return linkIntegrity
  }

  public func restartLinkIntegrityCheck(expected: LinkIdentity, previous: LinkIntegrity) -> LinkIntegrity {
    linkIntegrityProbeStarted = false
    linkIntegrityCheckId += 1
    observations = LinkIdentity(linkVersion: LinkIdentity.currentLinkVersion)
    if previous == .mismatched {
      linkIntegrity = previous
    } else if !expected.isComplete {
      linkIntegrity = .outdated
    } else {
      linkIntegrity = .checking
    }
    return linkIntegrity
  }

  public func markOutdatedIfIncomplete(expected: LinkIdentity) -> LinkIntegrity {
    if !expected.isComplete { linkIntegrity = .outdated }
    return linkIntegrity
  }

  public func markCheckTimedOut() -> LinkIntegrity {
    if linkIntegrity == .checking { linkIntegrity = .outdated }
    return linkIntegrity
  }

  public func claimLinkIntegrityProbe() -> Bool {
    if linkIntegrityProbeStarted { return false }
    linkIntegrityProbeStarted = true
    return true
  }

  public func observeFirmware(expected: LinkIdentity, firmware: String) -> LinkIntegrity {
    updateLinkIntegrity(expected: expected) { $0.firmware = firmware }
  }

  public func observeRefloat(expected: LinkIdentity, refloatVersion: String) -> LinkIntegrity {
    updateLinkIntegrity(expected: expected) {
      $0.refloatVersion = refloatVersion
      $0.refloatBaseVersion = LinkIdentity.normalizeRefloatBaseVersion(refloatVersion)
    }
  }

  public func observeBms(expected: LinkIdentity) -> LinkIntegrity {
    updateLinkIntegrity(expected: expected) { $0.hasBms = true }
  }

  public func markBmsMissing(expected: LinkIdentity) -> LinkIntegrity {
    if linkIntegrity == .mismatched { return linkIntegrity }
    if expected.hasBms == true, observations.hasBms != true {
      linkIntegrity = .mismatched
    }
    return linkIntegrity
  }

  private func updateLinkIntegrity(
    expected: LinkIdentity,
    mutate: (inout LinkIdentity) -> Void
  ) -> LinkIntegrity {
    if linkIntegrity == .outdated || linkIntegrity == .mismatched { return linkIntegrity }
    mutate(&observations)
    if !expected.isComplete {
      linkIntegrity = .outdated
    } else if expected.mismatches(observations) {
      linkIntegrity = .mismatched
    } else if expected.matches(observations) {
      linkIntegrity = .trusted
    } else {
      linkIntegrity = .checking
    }
    return linkIntegrity
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/runtime/BoardSession.kt
/// @parity /modules/vescape-core/src/index.ts `LinkIntegrity`
public enum LinkIntegrity: String {
  case unknown
  case checking
  case trusted
  case outdated
  case mismatched
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/runtime/BoardSession.kt `legalModeEnableError`
public func legalModeEnableError(
  phase: BoardPhase,
  activeBoardId: String?,
  linkIntegrity: LinkIntegrity,
  requestedBoardId: String
) -> (String, String)? {
  guard phase == .connected, activeBoardId == requestedBoardId else {
    return ("LEGAL_MODE_BOARD_NOT_CONNECTED", "Matching active Board Session required")
  }
  guard linkIntegrity == .trusted else {
    return ("LINK_NOT_TRUSTED", "Trusted Board Link required to enable Legal Mode")
  }
  return nil
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/runtime/BoardSession.kt
public struct LinkIdentity: Equatable, Sendable {
  public static let currentLinkVersion = 4

  public var linkVersion: Int?
  public var hasBms: Bool?
  public var firmware: String?
  public var refloatVersion: String?
  public var refloatBaseVersion: String?
  public var controllerId: String?

  public init(
    linkVersion: Int? = nil,
    hasBms: Bool? = nil,
    firmware: String? = nil,
    refloatVersion: String? = nil,
    refloatBaseVersion: String? = nil,
    controllerId: String? = nil
  ) {
    self.linkVersion = linkVersion
    self.hasBms = hasBms
    self.firmware = firmware
    self.refloatVersion = refloatVersion
    self.refloatBaseVersion = refloatBaseVersion
    self.controllerId = controllerId
  }

  public var isComplete: Bool {
    linkVersion == Self.currentLinkVersion &&
      hasBms != nil &&
      !(firmware?.trimmingCharacters(in: .whitespaces).isEmpty ?? true) &&
      !(refloatVersion?.trimmingCharacters(in: .whitespaces).isEmpty ?? true)
  }

  public func mismatches(_ observed: LinkIdentity) -> Bool {
    (observed.firmware != nil && observed.firmware != firmware) ||
      (observed.refloatVersion != nil && !packageVersionMatches(observed)) ||
      (observed.refloatBaseVersion != nil && !baseVersionMatches(observed)) ||
      (hasBms != nil && observed.hasBms != nil && observed.hasBms != hasBms)
  }

  public func matches(_ observed: LinkIdentity) -> Bool {
    observed.firmware == firmware &&
      packageVersionMatches(observed) &&
      baseVersionMatches(observed) &&
      (hasBms != true || observed.hasBms == true)
  }

  // @legacy-float saved-link: keep until legacy saved links migrate or require explicit re-link.
  // Removal checklist: /docs/legacy-float.md#saved-link
  private func packageVersionMatches(_ observed: LinkIdentity) -> Bool {
    if refloatVersion == observed.refloatVersion { return true }
    guard let expected = refloatVersion, let current = observed.refloatVersion,
      expected.range(of: #"^(?:Refloat|Float/Refloat) (\d+\.\d+)$"#, options: .regularExpression) == expected.startIndex..<expected.endIndex,
      current.range(of: #"^(?:Float|Refloat|Float/Refloat) (\d+\.\d+)(?:\.\d+(?:-.+)?)?$"#, options: .regularExpression) == current.startIndex..<current.endIndex
    else { return false }
    return Self.normalizeRefloatBaseVersion(expected) ==
      Self.normalizeRefloatBaseVersion(current)?.split(separator: ".").prefix(2).joined(separator: ".")
  }

  private func baseVersionMatches(_ observed: LinkIdentity) -> Bool {
    refloatBaseVersion == observed.refloatBaseVersion ||
      (packageVersionMatches(observed) &&
        refloatBaseVersion == Self.normalizeRefloatBaseVersion(refloatVersion) &&
        observed.refloatBaseVersion == Self.normalizeRefloatBaseVersion(observed.refloatVersion))
  }

  public static func normalizeRefloatBaseVersion(_ version: String?) -> String? {
    guard let version = version?.trimmingCharacters(in: .whitespacesAndNewlines), !version.isEmpty else {
      return nil
    }
    guard let match = version.range(of: #"\b\d+\.\d+(?:\.\d+)?\b"#, options: .regularExpression) else {
      return nil
    }
    return String(version[match])
  }
}
