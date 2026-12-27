import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/SimulatedGpsSource.kt `SimulatedGpsSource`
internal enum SimulatedGpsSource: Equatable {
  case os
  case replay
  case world
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/SimulatedGpsSource.kt `resolveSimulatedGpsSource`
internal func resolveSimulatedGpsSource(
  replayActive: Bool,
  virtualBoardActive: Bool,
  realBoardActive: Bool,
  worldGpsActive: Bool?
) -> SimulatedGpsSource {
  if replayActive { return .replay }
  if realBoardActive { return .os }
  if virtualBoardActive { return worldGpsActive == false ? .os : .world }
  return worldGpsActive == true ? .world : .os
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/SimulatedGpsSource.kt `resolveVirtualHeading`
internal func resolveVirtualHeading(
  rawHeadingDeg: Double?,
  replayActive: Bool,
  realBoardActive: Bool
) -> Double? {
  guard !replayActive, !realBoardActive, let heading = rawHeadingDeg, heading.isFinite else { return nil }
  return heading
}
