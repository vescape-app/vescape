import Foundation
import VescapeCore

internal func reportBatterySocCatalogFailure(_ failure: BatterySocEstimator.CatalogFailure) {
  switch failure {
  case .missing:
    UnexpectedNativeError.report(
      operation: "battery_soc_catalog_load", category: "bundled_asset", error: CocoaError(.fileNoSuchFile)
    )
  case .corrupt:
    UnexpectedNativeError.report(
      operation: "battery_soc_catalog_parse", category: "bundled_asset", error: CocoaError(.fileReadCorruptFile)
    )
  }
}
