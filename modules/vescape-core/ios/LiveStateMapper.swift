import Foundation
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/LiveStateMapper.kt `buildLiveState`
/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `liveStateMap`
/// @parity /modules/vescape-core/src/index.ts `LiveStateEvent`
enum LiveStateMapper {
  private static let lock = NSLock()
  private static var cachedSelectedBoardId: String?

  static func setSelectedBoardId(_ boardId: String?) {
    lock.withLock { cachedSelectedBoardId = boardId }
  }

  static func buildLiveState(
    coordinator: BoardSessionController = .shared,
    appData: AppDataRepository = .shared,
    includeRecent: Bool = false
  ) -> [String: Any?] {
    RecordingStorageFailure.initialize()
    let settings: [String: Any?]
    do { settings = try appData.getSettings() }
    catch {
      RecordingStorageFailure.reportRead(operation: "live_state_settings_read", error: error)
      settings = [:]
    }
    let selectedBoardId = lock.withLock { cachedSelectedBoardId }
    return onMainSync { () -> [String: Any?] in
      [
        "board": [
          "phase": coordinator.phase.rawValue,
          "selectedBoardId": selectedBoardId ?? settings["selectedBoardId"] ?? nil,
          "connectedBoardId": coordinator.connectedBoardId,
          "bleId": coordinator.bleId,
          "name": coordinator.boardName,
          "connectionSeq": coordinator.connectionSeq,
          "lastTelemetryAt": coordinator.lastTelemetryAt,
          "recentTelemetry": includeRecent ? coordinator.recentTelemetry() : [],
          "error": coordinator.boardError,
          "autoConnect": settings["autoConnect"] as? Bool ?? true,
          "linkIntegrity": coordinator.linkIntegrity.rawValue,
          "remoteTilt": coordinator.remoteTiltState(),
        ] as [String: Any?],
        "gps": [
          "phase": coordinator.gpsPhase(),
          "mode": coordinator.gpsMode(),
          "latestFix": coordinator.gpsLatestPreciseLocation(),
          "latestApproximateFix": coordinator.gpsLatestLocation(),
          "latestPreciseFix": coordinator.gpsLatestPreciseLocation(),
          "recentLocations": includeRecent ? coordinator.gpsRecentLocations() : [],
          "error": coordinator.gpsLastError(),
        ] as [String: Any?],
        "scan": [
          "phase": coordinator.scanPhase,
          "devices": [] as [Any],
          "error": coordinator.scanError,
        ] as [String: Any?],
        "reach": [
          "boardIds": coordinator.connects.reach.boardIds,
          "switchBoardId": coordinator.connects.reach.switchBoardId,
        ] as [String: Any?],
        "watchSession": coordinator.connects.watchSession.map(watchSessionWire),
        "recording": [
          "enabled": coordinator.telemetryRecordingEnabled(),
          "paused": coordinator.recordingPaused(),
          "activeBoardId": coordinator.recordingActiveBoardId(),
          // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/LiveStateMapper.kt
          "startedAt": nil,
          "failure": coordinator.recordingFailure().map(recordingFailureState),
        ] as [String: Any?],
      ]
    }
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/LiveStateMapper.kt `watchSessionWire`
/// @parity /modules/vescape-core/src/index.ts `WatchSession`
private func watchSessionWire(_ session: WatchSession) -> [String: Any?] {
  [
    "boardId": session.boardId,
    "state": session.state.rawValue,
    "recording": session.recording,
    "takingOver": session.takingOver,
  ]
}
