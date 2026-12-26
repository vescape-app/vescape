import CoreLocation
import Foundation

internal enum LegalPolicyResolution: Equatable {
  case resolved(String?)
  case unavailable
  case cancelled
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LegalPolicyResolver.kt
internal final class LegalPolicyResolver {
  private let document: () -> LegalPolicyDocument
  private let countryLookup: (Double, Double) async throws -> String?

  init(
    document: @escaping () -> LegalPolicyDocument = { LegalPolicyCoordinator.shared.current },
    countryLookup: @escaping (Double, Double) async throws -> String? = { latitude, longitude in
      try await CLGeocoder().reverseGeocodeLocation(
        CLLocation(latitude: latitude, longitude: longitude)
      ).first?.isoCountryCode
    }
  ) {
    self.document = document
    self.countryLookup = countryLookup
  }

  func resolve(latitude: Double, longitude: Double) async -> LegalPolicyResolution {
    do {
      let rawCode = try await countryLookup(latitude, longitude)
      let active = document()
      guard !active.countryCodesWithSpeeds.isEmpty, let rawCode else {
        return .unavailable
      }
      return .resolved(Self.normalizeCountryCode(rawCode, supported: active.countryCodesWithSpeeds))
    } catch {
      if error is CancellationError || Task.isCancelled { return .cancelled }
      return .unavailable
    }
  }

  static func normalizeCountryCode(_ raw: String?, supported: Set<String>) -> String? {
    guard let code = raw?.trimmingCharacters(in: .whitespaces).uppercased() else { return nil }
    return supported.contains(code) ? code : nil
  }
}
