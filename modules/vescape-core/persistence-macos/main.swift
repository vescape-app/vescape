import Foundation
import GRDB
import VescapeCore

struct Failure: Error, CustomStringConvertible {
  let description: String
}

final class AppDataRepository {
  static let shared = AppDataRepository()
  func getSettings() -> [String: Any?] { [:] }
}

enum ExternalChunkIngest {
  static func discardFenced() -> [BatchAck] { [] }
  static func dispatch(_ acks: [BatchAck]) {}
}

final class TelemetryRepository {
  static let shared = TelemetryRepository()
  func flushBlocking() {}
  func beginDatabaseSwap() {}
  func endDatabaseSwap() {}
}

func telemetryInt(_ raw: Any?) -> Int? { (raw as? NSNumber)?.intValue }
func telemetryLong(_ raw: Any?) -> Int64? { (raw as? NSNumber)?.int64Value }

let started = Date()
let root = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
let remainingFixture = try JSONSerialization.jsonObject(with: Data(contentsOf: root.appendingPathComponent("shared/remaining-stores-persistence-contract.json"))) as! [String: Any]
try require(remainingFixture["scenario"] as? String == "remaining-stores-close-reopen-rollback", "unknown remaining-store scenario")
let remainingZone = remainingFixture["privacyZone"] as! [String: Any]
let remainingDiagnostic = remainingFixture["diagnostic"] as! [String: Any]
let remainingWarning = remainingFixture["warning"] as! [String: Any]
let remainingFault = remainingFixture["fault"] as! [String: Any]
let remainingConfig = remainingFixture["config"] as! [String: Any]
let remainingNavigation = remainingFixture["navigation"] as! [String: Any]
let remainingMaintenance = remainingFixture["maintenance"] as! [String: Any]
let remainingURL = FileManager.default.temporaryDirectory.appendingPathComponent("vescape-remaining-\(UUID().uuidString).db")
var remainingQueue: DatabaseQueue? = try DatabaseQueue(path: remainingURL.path)
try VescapeDatabase.migrator.migrate(remainingQueue!)
var settingsStore = BoardSettingsPersistence(writer: remainingQueue!)
func encodedSetting(_ key: String) throws -> PersistedAppSetting {
  let data = try JSONSerialization.data(withJSONObject: remainingNavigation[key]!, options: [.fragmentsAllowed])
  return .init(key: key, valueJson: String(decoding: data, as: UTF8.self), updatedAt: 900)
}
try settingsStore.saveSettings([
  try encodedSetting("path"), try encodedSetting("profile"),
  try encodedSetting("latitude"), try encodedSetting("longitude"),
].enumerated().map { index, setting in
  let keys = ["navigationPath", "navigationProfile", "directionPointLatitude", "directionPointLongitude"]
  return .init(key: keys[index], valueJson: setting.valueJson, updatedAt: setting.updatedAt)
})
var zoneStore = PrivacyZonePersistence(writer: remainingQueue!)
try zoneStore.save(.init(id: remainingZone["id"] as! String, preset: remainingZone["preset"] as! String, name: remainingZone["name"] as! String, icon: "home", centerLatitudeE7: Int64(int(remainingZone["centerLatitudeE7"])), centerLongitudeE7: Int64(int(remainingZone["centerLongitudeE7"])), privacyZoneEnabled: true, privacyRadiusMeters: Int64(int(remainingZone["radiusMeters"])), createdAt: Int64(int(remainingZone["createdAt"])), updatedAt: Int64(int(remainingZone["updatedAt"]))))
var diagnosticStore = DiagnosticEventPersistence(writer: remainingQueue!)
try diagnosticStore.insert(.init(id: nil, occurredAtMs: Int64(int(remainingDiagnostic["occurredAtMs"])), elapsedRealtimeMs: 1, eventName: remainingDiagnostic["eventName"] as! String, operation: nil, phase: nil, boardId: nil, message: nil, propertiesJson: "{}"))
try remainingQueue!.close()
remainingQueue = try DatabaseQueue(path: remainingURL.path)
settingsStore = BoardSettingsPersistence(writer: remainingQueue!)
let reopenedNavigationPath = try settingsStore.setting("navigationPath")?.valueJson
let expectedNavigationPath = try encodedSetting("path").valueJson
let reopenedNavigationProfile = try settingsStore.setting("navigationProfile")?.valueJson
let expectedNavigationProfile = try encodedSetting("profile").valueJson
try require(reopenedNavigationPath == expectedNavigationPath, "Navigation path reopen")
try require(reopenedNavigationProfile == expectedNavigationProfile, "Navigation profile reopen")
zoneStore = PrivacyZonePersistence(writer: remainingQueue!)
let reopenedZones = try zoneStore.places()
try require(reopenedZones.first?.id == remainingZone["id"] as? String, "Privacy Zone reopen")
diagnosticStore = DiagnosticEventPersistence(writer: remainingQueue!)
let diagnosticName = try diagnosticStore.events(fromMs: 0, toMs: Int64.max, boardId: nil, limit: 10).first?.eventName
try require(diagnosticName == remainingDiagnostic["eventName"] as? String, "Diagnostic Event reopen")
var warningStore = BoardWarningStore(dbWriter: remainingQueue!)
let warningBoardId = remainingWarning["boardId"] as! String
let warningKind = remainingWarning["kind"] as! String
try warningStore.upsert(.init(boardId: warningBoardId, kind: warningKind, severity: remainingWarning["severity"] as! String, firstDetectedAtMs: Int64(int(remainingWarning["firstDetectedAtMs"])), lastDetectedAtMs: Int64(int(remainingWarning["lastDetectedAtMs"])), payloadJson: remainingWarning["payloadJson"] as! String))
try warningStore.upsert(.init(boardId: warningBoardId, kind: warningKind, severity: "critical", firstDetectedAtMs: Int64(int(remainingWarning["firstDetectedAtMs"])), lastDetectedAtMs: Int64(int(remainingWarning["updatedLastDetectedAtMs"])), payloadJson: remainingWarning["payloadJson"] as! String))
try remainingQueue!.write { db in try db.execute(sql: "UPDATE board_warnings SET severity = ? WHERE board_id = ? AND kind = ?", arguments: [remainingWarning["invalidSeverity"] as! String, warningBoardId, warningKind]) }
var invalidWarningSeverityFailed = false
do { _ = try warningStore.get(warningBoardId, warningKind) } catch { invalidWarningSeverityFailed = true }
try require(invalidWarningSeverityFailed, "invalid Board Warning severity accepted")
try remainingQueue!.write { db in try db.execute(sql: "UPDATE board_warnings SET severity = 'critical' WHERE board_id = ? AND kind = ?", arguments: [warningBoardId, warningKind]) }
let updatedWarnings = try warningStore.getForBoard(warningBoardId)
try require(updatedWarnings.first?.lastDetectedAtMs == Int64(int(remainingWarning["updatedLastDetectedAtMs"])), "Board Warning upsert")
let faultBoardId = remainingFault["boardId"] as! String
let firstFaultId = remainingFault["firstId"] as! String
var faultStore = VescFaultStore(dbWriter: remainingQueue!)
var firstFault = VescFaultOccurrence(id: firstFaultId, boardId: faultBoardId, code: int(remainingFault["firstCode"]), occurredAtMs: Int64(int(remainingFault["occurredAtMs"])), lastObservedAtMs: Int64(int(remainingFault["occurredAtMs"])), clearedAtMs: nil, dismissed: false)
try faultStore.upsert(firstFault)
let didDismissFault = try faultStore.setDismissed(firstFaultId, true)
try require(didDismissFault, "VESC Fault dismiss")
firstFault.lastObservedAtMs = Int64(int(remainingFault["advancedAtMs"])); firstFault.clearedAtMs = Int64(int(remainingFault["clearedAtMs"]))
try faultStore.upsert(firstFault)
let secondFault = VescFaultOccurrence(id: remainingFault["secondId"] as! String, boardId: faultBoardId, code: int(remainingFault["secondCode"]), occurredAtMs: Int64(int(remainingFault["secondOccurredAtMs"])), lastObservedAtMs: Int64(int(remainingFault["secondOccurredAtMs"])), clearedAtMs: nil, dismissed: false)
try faultStore.upsert(secondFault)
let openFault = try faultStore.openLive(faultBoardId)
let progressedFaults = try faultStore.getForBoard(faultBoardId)
try require(openFault?.id == secondFault.id, "VESC Fault live progression")
try require(progressedFaults.last?.dismissed == true, "VESC Fault lifecycle overwrote dismissal")
var captureStore = VescFaultCaptureStore(dbWriter: remainingQueue!)
let sampleValues = remainingFault["captureSamples"] as! [[String: Any]]
func faultSample(_ value: [String: Any]) -> VescFaultCaptureSample {
  .init(capturedAtMs: Int64(int(value["capturedAtMs"])), speed: (value["speed"] as! NSNumber).doubleValue, dutyCycle: nil, erpm: nil, batteryVoltage: nil, batteryCurrent: nil, motorCurrent: nil, tempMosfet: nil, tempMotor: nil, pitch: nil, roll: nil, balancePitch: nil, adc1: nil, adc2: nil, state: int(value["state"]))
}
try captureStore.saveCapture(.init(occurrenceId: firstFaultId, boardId: faultBoardId, startedAtMs: Int64(int(remainingFault["captureStartedAtMs"])), openedAtMs: Int64(int(remainingFault["occurredAtMs"])), sampleCount: sampleValues.count), samples: sampleValues.map(faultSample))
try remainingQueue!.close()
remainingQueue = try DatabaseQueue(path: remainingURL.path)
warningStore = BoardWarningStore(dbWriter: remainingQueue!); faultStore = VescFaultStore(dbWriter: remainingQueue!); captureStore = VescFaultCaptureStore(dbWriter: remainingQueue!)
zoneStore = PrivacyZonePersistence(writer: remainingQueue!)
diagnosticStore = DiagnosticEventPersistence(writer: remainingQueue!)
let reopenedWarning = try warningStore.get(warningBoardId, warningKind)
let reopenedFaults = try faultStore.getAll()
let reopenedCaptureSamples = try captureStore.getSamples(firstFaultId)
try require(reopenedWarning?.severity == "critical", "Board Warning reopen")
try require(reopenedFaults.count == 2, "VESC Fault reopen")
let didClearWarning = try warningStore.delete(warningBoardId, warningKind)
try require(didClearWarning, "Board Warning clear")
let clearedWarning = try warningStore.get(warningBoardId, warningKind)
try require(clearedWarning == nil, "Board Warning clear persisted")
try warningStore.upsert(.init(boardId: warningBoardId, kind: warningKind, severity: "critical", firstDetectedAtMs: Int64(int(remainingWarning["firstDetectedAtMs"])), lastDetectedAtMs: Int64(int(remainingWarning["updatedLastDetectedAtMs"])), payloadJson: remainingWarning["payloadJson"] as! String))
let reopenedCapture = try captureStore.getCapture(firstFaultId)
try require(reopenedCapture?.sampleCount == sampleValues.count, "VESC Fault Capture reopen")
try require(reopenedCaptureSamples.map(\.capturedAtMs) == [7800, 7900], "VESC Fault Capture ordering")
try remainingQueue!.write { db in try db.execute(sql: "CREATE TRIGGER fail_fault_sample BEFORE INSERT ON vesc_fault_capture_samples WHEN NEW.captured_at = 7900 BEGIN SELECT RAISE(FAIL, 'late fault capture failure'); END") }
do { try captureStore.saveCapture(.init(occurrenceId: secondFault.id, boardId: faultBoardId, startedAtMs: 6000, openedAtMs: 8000, sampleCount: sampleValues.count), samples: sampleValues.map(faultSample)); throw Failure(description: "failed VESC Fault Capture save reported success") } catch is DatabaseError {}
let failedCaptureSamples = try captureStore.getSamples(secondFault.id)
try require(failedCaptureSamples.isEmpty, "failed VESC Fault Capture append was not rolled back")
let failedCapture = try captureStore.getCapture(secondFault.id)
try require(failedCapture == nil, "failed VESC Fault Capture left metadata")
try remainingQueue!.write { db in try db.drop(table: "board_warnings") }
do { _ = try warningStore.getAll(); throw Failure(description: "Board Warning query failure became empty") } catch is DatabaseError {}
try remainingQueue!.write { db in try db.drop(table: "vesc_fault_occurrences") }
do { _ = try faultStore.getAll(); throw Failure(description: "VESC Fault query failure became empty") } catch is DatabaseError {}
try remainingQueue!.write { db in try db.execute(sql: "CREATE TRIGGER fail_zone_update BEFORE UPDATE ON places BEGIN SELECT RAISE(FAIL, 'late zone failure'); END") }
let storedZone = try zoneStore.places().first!
do { try zoneStore.save(.init(id: storedZone.id, preset: storedZone.preset, name: storedZone.name, icon: storedZone.icon, centerLatitudeE7: storedZone.centerLatitudeE7, centerLongitudeE7: storedZone.centerLongitudeE7, privacyZoneEnabled: false, privacyRadiusMeters: 200, createdAt: storedZone.createdAt, updatedAt: 4000)); throw Failure(description: "failed Place update reported success") } catch is DatabaseError {}
let zonesAfterFailure = try zoneStore.places()
try require(zonesAfterFailure.first?.privacyZoneEnabled == true, "failed Place update changed row")
try remainingQueue!.write { db in try db.execute(sql: "DROP TRIGGER fail_zone_update") }
try zoneStore.delete(id: remainingZone["id"] as! String)
let zonesAfterDelete = try zoneStore.places()
try require(zonesAfterDelete.isEmpty, "Place delete")
try diagnosticStore.clear()
let diagnosticsAfterClear = try diagnosticStore.events(fromMs: 0, toMs: Int64.max, boardId: nil, limit: 10)
try require(diagnosticsAfterClear.isEmpty, "Diagnostic Event clear")
try remainingQueue!.write { db in try db.execute(sql: "CREATE TRIGGER fail_diagnostic_insert BEFORE INSERT ON diagnostic_events BEGIN SELECT RAISE(FAIL, 'diagnostic unavailable'); END") }
do {
  try diagnosticStore.insert(.init(id: nil, occurredAtMs: 14_000, elapsedRealtimeMs: 3, eventName: "must-fail", operation: nil, phase: nil, boardId: nil, message: nil, propertiesJson: "{}"))
  throw Failure(description: "failed Diagnostic Event insert reported success")
} catch is DatabaseError {}
let configBoardId = remainingConfig["boardId"] as! String
let configBase = remainingConfig["baseVersion"] as! String
var boardConfigStore = BoardConfigStore(dbWriter: remainingQueue!)
var motorConfigStore = MotorConfigStore(dbWriter: remainingQueue!)
func boardValues(_ key: String, at: Int64, value: Double? = nil) -> BoardConfigValues {
  var json = remainingConfig[key] as! [String: Any]
  if let value { json["kp"] = value }
  return BoardConfigValues(boardId: configBoardId, refloatBaseVersion: configBase, capturedAtMs: at, freshness: .fresh, values: json, writeBase: nil)
}
func motorValues(_ key: String, at: Int64, value: Double? = nil) -> MotorConfigValues {
  var json = (remainingConfig[key] as! [String: Any]).mapValues { ($0 as! NSNumber).doubleValue }
  if let value { json["l_temp_fet_start"] = value }
  return MotorConfigValues(boardId: configBoardId, signature: UInt32(int(remainingConfig["signature"])), firmware: remainingConfig["firmware"] as! String, capturedAtMs: at, freshness: .fresh, values: json)
}
try boardConfigStore.saveFresh(boardValues("initialBoard", at: 1000))
let initialNotice = try boardConfigStore.loadNotice(boardId: configBoardId)
try require(initialNotice == nil, "first Board config created notice")
try boardConfigStore.saveFresh(boardValues("updatedBoard", at: 2000))
try motorConfigStore.saveFresh(motorValues("initialMotor", at: 3000))
try motorConfigStore.saveFresh(motorValues("updatedMotor", at: 4000))
try boardConfigStore.saveFresh(boardValues("updatedBoard", at: 4500, value: 3))
try remainingQueue!.close()
remainingQueue = try DatabaseQueue(path: remainingURL.path)
boardConfigStore = BoardConfigStore(dbWriter: remainingQueue!)
motorConfigStore = MotorConfigStore(dbWriter: remainingQueue!)
let reopenedBoardConfig = try boardConfigStore.load(boardId: configBoardId, refloatBaseVersion: configBase)
let reopenedMotorConfig = try motorConfigStore.loadLatest(boardId: configBoardId)
let reopenedConfigNotice = try boardConfigStore.loadNotice(boardId: configBoardId)
try require(reopenedBoardConfig?.number("kp") == 3, "Board config reopen")
try require(reopenedMotorConfig?.number("l_temp_fet_start") == 85, "Motor config reopen")
try require(reopenedConfigNotice?.diffs.map(\.fieldId) == ["kp", "l_temp_fet_start"], "Board/Motor notice merge")
try remainingQueue!.write { db in try db.execute(sql: "CREATE TRIGGER fail_motor_baseline BEFORE UPDATE ON motor_config_values BEGIN SELECT RAISE(FAIL, 'late config failure'); END") }
do { try motorConfigStore.saveFresh(motorValues("updatedMotor", at: 5000, value: 90)); throw Failure(description: "failed Motor config save reported success") } catch is DatabaseError {}
let motorAfterFailure = try motorConfigStore.loadLatest(boardId: configBoardId)
let noticeAfterFailure = try boardConfigStore.loadNotice(boardId: configBoardId)
try require(motorAfterFailure?.number("l_temp_fet_start") == 85, "failed Motor config changed baseline")
try require(noticeAfterFailure?.detectedAtMs == 4500, "failed Motor config changed notice")
try remainingQueue!.write { db in
  try db.execute(sql: "DROP TRIGGER fail_motor_baseline")
  try db.execute(sql: "UPDATE board_config_change_notices SET diffs_json = 'not-json' WHERE board_id = ?", arguments: [configBoardId])
}
do { try motorConfigStore.saveFresh(motorValues("updatedMotor", at: 6000, value: 90)); throw Failure(description: "corrupt notice accepted") } catch is DecodingError {}
let motorAfterCorruption = try motorConfigStore.loadLatest(boardId: configBoardId)
try require(motorAfterCorruption?.number("l_temp_fet_start") == 85, "corrupt notice changed baseline")
try remainingQueue!.write { db in try db.execute(sql: "UPDATE board_config_values SET values_json = 'not-json' WHERE board_id = ?", arguments: [configBoardId]) }
do { try boardConfigStore.saveFresh(boardValues("updatedBoard", at: 7000, value: 4)); throw Failure(description: "corrupt Board baseline accepted") } catch is CocoaError {} catch is ConfigStorageError {} catch is DecodingError {}
try boardConfigStore.clear(boardId: configBoardId)
try motorConfigStore.clear(boardId: configBoardId)
let clearedBoardConfig = try boardConfigStore.load(boardId: configBoardId, refloatBaseVersion: configBase)
let clearedMotorConfig = try motorConfigStore.loadLatest(boardId: configBoardId)
try require(clearedBoardConfig == nil, "Board config clear")
try require(clearedMotorConfig == nil, "Motor config clear")
var invalidIgnoredCount = 0
boardConfigStore = BoardConfigStore(dbWriter: remainingQueue!, onInvalidIgnoredFields: { _ in invalidIgnoredCount += 1 })
motorConfigStore = MotorConfigStore(dbWriter: remainingQueue!, onInvalidIgnoredFields: { _ in invalidIgnoredCount += 1 })
try motorConfigStore.saveFresh(
  MotorConfigValues(
    boardId: configBoardId,
    signature: UInt32(int(remainingConfig["signature"])),
    firmware: remainingConfig["firmware"] as! String,
    capturedAtMs: 8000,
    freshness: .fresh,
    values: ["foc_offsets_current[0]": 2010.43, "foc_offsets_voltage[0]": -0.0062, "l_current_max": 160.0]
  )
)
try motorConfigStore.saveFresh(
  MotorConfigValues(
    boardId: configBoardId,
    signature: UInt32(int(remainingConfig["signature"])),
    firmware: remainingConfig["firmware"] as! String,
    capturedAtMs: 8100,
    freshness: .fresh,
    values: ["foc_offsets_current[0]": 2010.67, "foc_offsets_voltage[0]": -0.0061, "l_current_max": 160.0]
  )
)
try require(try boardConfigStore.loadNotice(boardId: configBoardId) == nil, "volatile FOC offsets created notice")
try require(try motorConfigStore.loadLatest(boardId: configBoardId)?.number("foc_offsets_current[0]") == 2010.67, "volatile FOC offset baseline not updated")
try remainingQueue!.write { db in
  let legacy = BoardConfigChangeNotice(
    boardId: configBoardId,
    detectedAtMs: 8150,
    diffs: [
      BoardConfigChangeDiff(fieldId: "foc_offsets_current[0]", label: "foc_offsets_current[0]", unit: nil, oldValue: .number(2010.43), newValue: .number(2010.67)),
      BoardConfigChangeDiff(fieldId: "ki", label: "ki", unit: nil, oldValue: .number(2.0), newValue: .number(3.0)),
    ]
  )
  try ConfigNoticeRecord(boardId: configBoardId, detectedAt: 8150, diffsJson: legacy.diffsJson()).save(db)
}
try require(try boardConfigStore.loadNotice(boardId: configBoardId)?.diffs.map(\.fieldId) == ["ki"], "legacy notice did not filter volatile FOC offsets")
try boardConfigStore.dismissNotice(boardId: configBoardId)
try boardConfigStore.saveFresh(BoardConfigValues(boardId: configBoardId, refloatBaseVersion: configBase, capturedAtMs: 8200, freshness: .fresh, values: ["kp": 1.0, "ki": 2.0], writeBase: nil))
try remainingQueue!.write { db in
  try PersistedBoardSetting(boardId: configBoardId, key: BoardConfigChangeNotice.ignoredFieldsSettingKey, valueJson: "not-json", updatedAt: 8220).save(db)
}
try boardConfigStore.saveFresh(BoardConfigValues(boardId: configBoardId, refloatBaseVersion: configBase, capturedAtMs: 8230, freshness: .fresh, values: ["kp": 1.0, "ki": 2.0], writeBase: nil))
try require(invalidIgnoredCount > 0, "invalid ignored fields setting was not reported")
try boardConfigStore.clearIgnoredFields(boardId: configBoardId)
try boardConfigStore.setFieldIgnored(boardId: configBoardId, fieldId: "kp", ignored: true)
try boardConfigStore.saveFresh(BoardConfigValues(boardId: configBoardId, refloatBaseVersion: configBase, capturedAtMs: 8300, freshness: .fresh, values: ["kp": 5.0, "ki": 3.0], writeBase: nil))
try require(try boardConfigStore.loadNotice(boardId: configBoardId)?.diffs.map(\.fieldId) == ["ki"], "ignored board config field created notice")
try require(try boardConfigStore.load(boardId: configBoardId, refloatBaseVersion: configBase)?.number("kp") == 5.0, "ignored board config baseline not updated")
try boardConfigStore.setFieldIgnored(boardId: configBoardId, fieldId: "ki", ignored: true)
try require(try boardConfigStore.loadNotice(boardId: configBoardId) == nil, "ignored notice field still loaded")
let ignoredSaved = try remainingQueue!.read { db in
  try BoardConfigStore.loadIgnoredFields(db, boardId: configBoardId)
}
try require(ignoredSaved == ["kp", "ki"], "ignored fields setting not updated")
try boardConfigStore.setFieldIgnored(boardId: configBoardId, fieldId: "ki", ignored: false)
try require(try boardConfigStore.loadNotice(boardId: configBoardId)?.diffs.map(\.fieldId) == ["ki"], "unignored notice field did not restore")
try boardConfigStore.clearIgnoredFields(boardId: configBoardId)
try remainingQueue!.close()
try FileManager.default.removeItem(at: remainingURL)

let maintenanceURL = FileManager.default.temporaryDirectory.appendingPathComponent("vescape-maintenance-\(UUID().uuidString).db")
var maintenanceQueue: DatabaseQueue? = try DatabaseQueue(path: maintenanceURL.path)
try VescapeDatabase.migrator.migrate(maintenanceQueue!)
let maintenanceFrames = remainingMaintenance["frames"] as! [[String: Any]]
func maintenanceFrame(_ at: Int64, _ boardId: String) -> RecordingPersistenceSQL.Frame {
  .init(capturedAtMs: at, elapsedRealtimeMs: at, boardId: boardId, canId: nil, flags: 1,
        changedMask1: Int.max, changedMask2: 1, speedCentiKmh: Int(at), batteryVoltageMv: 80_000,
        motorCurrentMa: 1_000, batteryCurrentMa: 500, dutyPermille: 100, pitchCentiDeg: 0,
        rollCentiDeg: 0, balancePitchCentiDeg: 0, balanceCurrentMa: 0, erpm: 1_000, state: 1,
        switchState: 1, adc1Milli: 0, adc2Milli: 0, odometerCm: at, tempMosfetDeciC: 300,
        tempMotorDeciC: 300)
}
try maintenanceQueue!.write { db in
  for value in maintenanceFrames {
    let at = Int64(int(value["at"])); let board = value["boardId"] as! String
    let frame = maintenanceFrame(at, board)
    try db.execute(sql: RecordingPersistenceSQL.insertFrame, arguments: RecordingPersistenceSQL.frameArguments(frame))
    try insertMarker(db, ["occurredAtMs": at, "elapsedRealtimeMs": at, "type": "m\(at)", "boardId": board])
  }
  let delta = remainingMaintenance["deltaFrame"] as! [String: Any]
  let reconstructed = maintenanceFrame(Int64(int(delta["at"])), delta["boardId"] as! String)
  try db.execute(sql: RecordingPersistenceSQL.insertFrame, arguments: RecordingPersistenceSQL.frameArguments(reconstructed))
  try insertMarker(db, ["occurredAtMs": int(delta["at"]), "elapsedRealtimeMs": int(delta["at"]), "type": "m-delta", "boardId": delta["boardId"]])
  try insertExclusion(db, .init(boardId: "board-a", reason: "test", startMs: 900, endMs: 1_100, sampleCount: 1))
  try insertExclusion(db, .init(boardId: "board-a", reason: "overlap-a", startMs: 61_500, endMs: 62_500, sampleCount: 1))
  try insertExclusion(db, .init(boardId: "board-b", reason: "overlap-b", startMs: 61_500, endMs: 62_500, sampleCount: 1))
  try insertExclusion(db, .init(boardId: "board-b", reason: "test", startMs: 183_900, endMs: 184_100, sampleCount: 1))
}
var maintenance = TelemetryMaintenancePersistence(writer: maintenanceQueue!)
let boardRange = remainingMaintenance["boardRange"] as! [String: Any]
let allBoardRange = remainingMaintenance["allBoardRange"] as! [String: Any]
let favoriteRange = remainingMaintenance["favorite"] as! [String: Any]
let earlyRange = remainingMaintenance["earlyRange"] as! [String: Any]
let prunedCount = try maintenance.deleteRanges([.init(startMs: Int64(int(earlyRange["fromMs"])), endMs: Int64(int(earlyRange["toMs"])))], boardId: nil, allBoards: true)
let boardDeletedCount = try maintenance.deleteRanges([.init(startMs: Int64(int(boardRange["fromMs"])), endMs: Int64(int(boardRange["toMs"])))], boardId: boardRange["boardId"] as? String, allBoards: false)
let exclusionsAfterBoardDelete = try maintenanceQueue!.read { db in
  try String.fetchAll(db, sql: "SELECT reason FROM metric_exclusion_ranges WHERE start_ms = 61500 ORDER BY reason")
}
try require(exclusionsAfterBoardDelete == ["overlap-a"], "Board range preserves peer exclusions")
let allBoardDeletedCount = try maintenance.deleteRanges([.init(startMs: Int64(int(allBoardRange["fromMs"])), endMs: Int64(int(allBoardRange["toMs"])))], boardId: nil, allBoards: true)
try require(prunedCount == 1, "maintenance early range count")
try require(boardDeletedCount == 1, "maintenance Board range count")
try require(allBoardDeletedCount == 1, "maintenance all-Board range count")
let maintenanceFavoriteStore = FavoriteStore(dbWriter: maintenanceQueue!)
try maintenanceFavoriteStore.insert(.init(id: "pin", boardId: "board-b", name: nil, startMs: Int64(int(favoriteRange["fromMs"])), endMs: Int64(int(favoriteRange["toMs"])), createdAtMs: 4_000, updatedAtMs: 4_000, summary: .init()))
let pins = try maintenanceFavoriteStore.list().map { expandTelemetryRangeToBuckets(.init(startMs: $0.startMs, endMs: $0.endMs)) }
try maintenance.clear(protectedRanges: pins)
try rebuildRideSummaries(maintenanceQueue!)
let rebuilt = try maintenanceQueue!.read { try Int.fetchOne($0, sql: "SELECT COUNT(*) FROM telemetry_minute_buckets") ?? 0 }
try require(rebuilt == 1, "maintenance rebuild count")
try maintenanceQueue!.write { db in
  for at in [Int64(245_000), 305_000] {
    let frame = maintenanceFrame(at, "board-b")
    try db.execute(sql: RecordingPersistenceSQL.insertFrame, arguments: RecordingPersistenceSQL.frameArguments(frame))
    try insertMarker(db, ["occurredAtMs": at, "elapsedRealtimeMs": at, "type": "late", "boardId": "board-b"])
  }
  try db.execute(sql: "CREATE TRIGGER fail_maintenance_marker BEFORE DELETE ON telemetry_markers WHEN OLD.occurred_at_ms = 305000 BEGIN SELECT RAISE(FAIL, 'late maintenance failure'); END")
}
do {
  let rollback = remainingMaintenance["rollbackRanges"] as! [[String: Any]]
  _ = try maintenance.deleteRanges(rollback.map { .init(startMs: Int64(int($0["fromMs"])), endMs: Int64(int($0["toMs"]))) }, boardId: nil, allBoards: true)
  throw Failure(description: "late maintenance failure reported success")
} catch is DatabaseError {}
try maintenanceQueue!.close()
maintenanceQueue = try DatabaseQueue(path: maintenanceURL.path)
maintenance = TelemetryMaintenancePersistence(writer: maintenanceQueue!)
try maintenanceQueue!.read { db in
  let frames = try Row.fetchAll(db, sql: "SELECT captured_at_ms FROM telemetry_frames ORDER BY captured_at_ms").map { $0["captured_at_ms"] as Int64 }
  let markers = try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM telemetry_markers")
  let buckets = try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM telemetry_minute_buckets")
  let rebuiltSamples = try Int.fetchOne(db, sql: "SELECT sample_count FROM telemetry_minute_buckets")
  let expectedFrames = (remainingMaintenance["expectedRemainingFrameTimes"] as! [NSNumber]).map(\.int64Value)
  try require(frames == expectedFrames, "maintenance rollback/reopen frames")
  try require(markers == 4, "maintenance marker preservation")
  try require(buckets == int(remainingMaintenance["expectedRebuiltBuckets"]), "maintenance rebuilt bucket reopen")
  try require(rebuiltSamples == int(remainingMaintenance["expectedRebuiltSampleCount"]), "maintenance rebuilt samples")
}
try maintenanceQueue!.close()
try FileManager.default.removeItem(at: maintenanceURL)
let trackURL = FileManager.default.temporaryDirectory.appendingPathComponent("vescape-track-\(UUID().uuidString).db")
var trackQueue = try DatabaseQueue(path: trackURL.path)
try VescapeDatabase.migrator.migrate(trackQueue)
let trackPoint = RideTrackPoint(boardId: "board-a", fixAtMs: 2000, latitudeE7: 510000000, longitudeE7: 170000000, accuracyCm: 3500, gpsSpeedCentiMps: 400, bearingCentiDeg: nil, altitudeCm: nil)
try trackQueue.write { db in
  for bucket in buildTelemetryBuckets([], locationPoints: rideTrackBucketPoints([trackPoint])) {
    try db.execute(sql: RecordingPersistenceSQL.upsertBucket, arguments: RecordingPersistenceSQL.bucketArguments(bucket))
  }
  try insertRideTrackPoint(db, trackPoint)
}
try trackQueue.close()
trackQueue = try DatabaseQueue(path: trackURL.path)
try trackQueue.read { db in
  let points = try fetchRideTrack(db, fromMs: 0, toMs: 10000, boardId: "board-a")
  try require(points.count == 1 && points[0]["accuracy_cm"] as Int? == 3500, "GPS-only reopen lost poor fix")
  let bucket = try Row.fetchOne(db, sql: "SELECT sample_count,gps_point_count FROM telemetry_minute_buckets")
  try require(bucket?["sample_count"] as Int? == 0 && bucket?["gps_point_count"] as Int? == 1, "GPS-only bucket invented telemetry")
}
try trackQueue.write { db in
  try db.execute(sql: "CREATE TRIGGER reject_track BEFORE INSERT ON ride_track_points BEGIN SELECT RAISE(FAIL, 'track failure'); END")
}
let lateTrackPoint = RideTrackPoint(boardId: "board-a", fixAtMs: 62000, latitudeE7: 510000000, longitudeE7: 170000000, accuracyCm: 500, gpsSpeedCentiMps: 400, bearingCentiDeg: nil, altitudeCm: nil)
var trackCommitFailed = false
do {
  try trackQueue.write { db in
    for bucket in buildTelemetryBuckets([], locationPoints: rideTrackBucketPoints([lateTrackPoint])) {
      try db.execute(sql: RecordingPersistenceSQL.upsertBucket, arguments: RecordingPersistenceSQL.bucketArguments(bucket))
    }
    try insertRideTrackPoint(db, lateTrackPoint)
  }
} catch is DatabaseError { trackCommitFailed = true }
try require(trackCommitFailed, "GPS insert fault did not propagate")
try trackQueue.close()
trackQueue = try DatabaseQueue(path: trackURL.path)
try trackQueue.read { db in
  let buckets = try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM telemetry_minute_buckets")
  let points = try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM ride_track_points")
  try require(buckets == 1 && points == 1, "GPS late failure leaked partial bucket")
}
try trackQueue.close()

let scopeQueue = try DatabaseQueue(path: trackURL.path)
try scopeQueue.write { db in
  try db.execute(sql: "DROP TRIGGER reject_track")
  let other = RideTrackPoint(boardId: "board-b", fixAtMs: 2000, latitudeE7: 510000000, longitudeE7: 170000000, accuracyCm: 500, gpsSpeedCentiMps: 400, bearingCentiDeg: nil, altitudeCm: nil)
  try insertRideTrackPoint(db, other)
  for bucket in buildTelemetryBuckets([], locationPoints: rideTrackBucketPoints([other])) {
    try db.execute(sql: RecordingPersistenceSQL.upsertBucket, arguments: RecordingPersistenceSQL.bucketArguments(bucket))
  }
}
_ = try TelemetryMaintenancePersistence(writer: scopeQueue).deleteRanges([TelemetryTimeRange(startMs: 0, endMs: 10000)], boardId: "board-a", allBoards: false)
try scopeQueue.read { db in
  let remaining = try fetchRideTrack(db, fromMs: 0, toMs: 10000, boardId: nil)
  try require(remaining.count == 1 && remaining[0]["board_id"] as String? == "board-b", "Board deletion removed another Board's GPS")
  let boards = try String.fetchAll(db, sql: "SELECT board_id FROM telemetry_minute_buckets")
  try require(boards == ["board-b"], "Board deletion removed another Board's bucket")
}
try scopeQueue.close()
try FileManager.default.removeItem(at: trackURL)

let fixtureURL = root.appendingPathComponent("shared/recording-persistence-contract.json")
let fixture = try JSONSerialization.jsonObject(with: Data(contentsOf: fixtureURL)) as! [String: Any]
let samples = fixture["samples"] as! [[String: Any]]
let expected = fixture["expected"] as! [String: Any]
let boardId = fixture["boardId"] as! String
try require(fixture["scenario"] as? String == "moving-recording-close-reopen", "unknown scenario")
let databaseURL = FileManager.default.temporaryDirectory.appendingPathComponent("vescape-contract-\(UUID().uuidString).db")
func int(_ value: Any?) -> Int { (value as! NSNumber).intValue }
let points = samples.map { sample in
  BucketTelemetryPoint(
    capturedAtMs: Int64(int(sample["capturedAtMs"])), boardId: boardId,
    speedCentiKmh: int(sample["speedCentiKmh"]), batteryVoltageMv: int(sample["batteryVoltageMv"]),
    motorCurrentMa: 5_000, batteryCurrentMa: 2_000, dutyPermille: 200,
    odometerCm: Int64(int(sample["odometerCm"])), tempMosfetDeciC: 300, tempMotorDeciC: 350
  )
}

/// @parity /modules/vescape-core/persistence-jvm/src/test/kotlin/expo/modules/vescapecore/database/DatabaseRestoreHostTest.kt `crossChunkFrames`
func crossChunkFrames() -> [RecordingPersistenceSQL.Frame] {
  [(Int64(60_000), 1), (60_500, 0), (120_500, 0)].enumerated().map { i, frame in
    .init(capturedAtMs: frame.0, elapsedRealtimeMs: frame.0, boardId: "cross-board", canId: nil, flags: frame.1,
          changedMask1: frame.1 == 1 ? (1 << 17) - 1 : 1, changedMask2: 0, speedCentiKmh: 100 * (i + 1),
          batteryVoltageMv: 80_000, motorCurrentMa: 0, batteryCurrentMa: 0, dutyPermille: 0, pitchCentiDeg: 0,
          rollCentiDeg: 0, balancePitchCentiDeg: 0, balanceCurrentMa: 0, erpm: 0, state: 0, switchState: 0,
          adc1Milli: 0, adc2Milli: 0, odometerCm: nil, tempMosfetDeciC: nil, tempMotorDeciC: nil)
  }
}

/// @parity /modules/vescape-core/persistence-jvm/src/test/kotlin/expo/modules/vescapecore/database/DatabaseRestoreHostTest.kt `crossTrackPoints`
func crossTrackPoints() -> [RideTrackPoint] {
  [
    RideTrackPoint(boardId: "cross-board", fixAtMs: 60_000, latitudeE7: 10_000_000, longitudeE7: -20_000_000,
                   accuracyCm: 400, gpsSpeedCentiMps: nil, bearingCentiDeg: 9_000, altitudeCm: -150),
    RideTrackPoint(boardId: "cross-board", fixAtMs: 61_000, latitudeE7: 10_000_311, longitudeE7: -20_000_097,
                   accuracyCm: nil, gpsSpeedCentiMps: 512, bearingCentiDeg: nil, altitudeCm: nil),
    RideTrackPoint(boardId: "cross-board", fixAtMs: 120_500, latitudeE7: 10_000_622, longitudeE7: -20_000_194,
                   accuracyCm: 450, gpsSpeedCentiMps: 530, bearingCentiDeg: 9_100, altitudeCm: -140),
  ]
}

func requireCrossTrack(_ db: Database, _ label: String) throws {
  let chunks = try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM ride_track_chunks WHERE minute_start_ms = 60000")
  try require(chunks == 1, "\(label) lost its Ride Track Chunk")
  let track = try fetchRideTrack(db, fromMs: 60_000, toMs: 121_000, boardId: "cross-board").map { "\(rideTrackPoint($0))" }
  try require(track == crossTrackPoints().map { "\($0)" }, "\(label) track differs: \(track)")
}

func requireCrossChunkSpeeds(_ db: Database, _ label: String) throws {
  let chunks = try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM telemetry_chunks WHERE minute_start_ms = 60000")
  try require(chunks == 1, "\(label) lost its Telemetry Chunk")
  var values = [Int64?](repeating: nil, count: TELEMETRY_CHUNK_VALUE_COLUMNS)
  let speeds = try telemetryFrameRows(db, fromMs: 60_000, toMs: 121_000, boardId: "cross-board", allBoards: false).map { row -> String in
    reconstructTelemetryValues(&values, flags: row["flags"], changedMask1: row["changed_mask_1"],
                               row: TELEMETRY_VALUE_COLUMN_NAMES.map { row[$0] as Int64? })
    return "\(row["captured_at_ms"] as Int64):\(values[0].map(String.init) ?? "-")"
  }
  try require(speeds == ["60000:100", "60500:200", "120500:300"], "\(label) chunk + buffer stream: \(speeds)")
}

func require(_ condition: @autoclosure () throws -> Bool, _ message: String) throws {
  if try !condition() { throw Failure(description: message) }
}

var queue: DatabaseQueue? = try DatabaseQueue(path: databaseURL.path)
try VescapeDatabase.migrator.migrate(queue!)
try queue!.write { db in
  var malformed = RecordingPersistenceSQL.insertFrame
  malformed.replace("?)", with: "?, ?)", maxReplacements: 1)
  do {
    try db.execute(sql: malformed, arguments: StatementArguments(Array(repeating: DatabaseValue.null, count: 31)))
    throw Failure(description: "original malformed frame insert unexpectedly succeeded")
  } catch is DatabaseError {}

  var malformedBucket = RecordingPersistenceSQL.upsertBucket
  malformedBucket.replace("?)", with: "?, ?)", maxReplacements: 1)
  do {
    try db.execute(sql: malformedBucket, arguments: StatementArguments(Array(repeating: DatabaseValue.null, count: 26)))
    throw Failure(description: "original malformed bucket insert unexpectedly succeeded")
  } catch is DatabaseError {}

  for sample in samples {
    let frame = RecordingPersistenceSQL.Frame(
      capturedAtMs: Int64(int(sample["capturedAtMs"])), elapsedRealtimeMs: Int64(int(sample["elapsedRealtimeMs"])),
      boardId: boardId, canId: nil, flags: 1, changedMask1: Int.max, changedMask2: 1,
      speedCentiKmh: int(sample["speedCentiKmh"]), batteryVoltageMv: int(sample["batteryVoltageMv"]),
      motorCurrentMa: 5000, batteryCurrentMa: 2000, dutyPermille: 200, pitchCentiDeg: 0,
      rollCentiDeg: 0, balancePitchCentiDeg: 0, balanceCurrentMa: 0, erpm: 1000, state: 1,
      switchState: 2, adc1Milli: 1000, adc2Milli: 1000, odometerCm: Int64(int(sample["odometerCm"])),
      tempMosfetDeciC: 300, tempMotorDeciC: 350
    )
    try db.execute(sql: RecordingPersistenceSQL.insertFrame, arguments: RecordingPersistenceSQL.frameArguments(frame))
  }
  for bucket in buildTelemetryBuckets(points) {
    try db.execute(sql: RecordingPersistenceSQL.upsertBucket, arguments: RecordingPersistenceSQL.bucketArguments(bucket))
  }
}
try queue!.close()
queue = try DatabaseQueue(path: databaseURL.path)
try queue!.read { db in
  let frameCount = try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM telemetry_frames")
  try require(frameCount == expected["frameCount"] as? Int, "frame count")
  let bucketCount = try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM telemetry_minute_buckets")
  try require(bucketCount == expected["bucketCount"] as? Int, "bucket count")
  let row = try Row.fetchOne(db, sql: "SELECT * FROM telemetry_minute_buckets")!
  try require(row["sample_count"] as Int == expected["sampleCount"] as! Int, "ride sample count")
  try require(row["first_sample_at_ms"] as Int == expected["rideStartAtMs"] as! Int, "ride start")
  try require(row["last_sample_at_ms"] as Int == expected["rideEndAtMs"] as! Int, "ride end")
  try require(row["moving_speed_sample_count"] as Int == int(expected["movingSampleCount"]), "moving count")
  try require(row["sum_moving_abs_speed_centi_kmh"] as Int == int(expected["sumMovingSpeedCentiKmh"]), "moving speed sum")
  try require(row["max_abs_speed_centi_kmh"] as Int == int(expected["maxSpeedCentiKmh"]), "max speed")
  try require(row["min_battery_voltage_mv"] as Int == int(expected["minBatteryVoltageMv"]), "min voltage")
  try require(row["first_odometer_cm"] as Int == int(expected["firstOdometerCm"]), "first odometer")
  try require(row["last_odometer_cm"] as Int == int(expected["lastOdometerCm"]), "last odometer")
}
try queue!.close()
try FileManager.default.removeItem(at: databaseURL)

let historyFixtureURL = root.appendingPathComponent("shared/history-read-contract.json")
let historyFixture = try JSONSerialization.jsonObject(with: Data(contentsOf: historyFixtureURL)) as! [String: Any]
try require(historyFixture["scenario"] as? String == "precomputed-history-reads", "unknown history scenario")
let historyExpected = historyFixture["expected"] as! [String: Any]
let gapMs = Int64(int(historyFixture["gapMs"]))
let historyURL = FileManager.default.temporaryDirectory.appendingPathComponent("vescape-history-\(UUID().uuidString).db")
let historyPool = try DatabasePool(path: historyURL.path)
try VescapeDatabase.migrator.migrate(historyPool)
let history = RideHistoryRepository(poolProvider: { historyPool }, gapMsProvider: { gapMs })
let profile = ProfileStatsRepository(poolProvider: { historyPool }, gapMsProvider: { gapMs })
let emptyPage = try history.getPage(["limit": int(historyFixture["pageSize"])])
try require((emptyPage["sessions"] as! [[String: Any?]]).count == int(historyExpected["emptySessionCount"]), "empty history")
let emptyStats = try profile.getProfileStatsSnapshot([:])
try require((emptyStats["total"] as! [String: Any?])["rideCount"] as! Int == int(historyExpected["emptyRideCount"]), "empty profile")

let current = buildTelemetryBuckets(points).first!
let nextPoints = samples.map { sample in
  BucketTelemetryPoint(
    capturedAtMs: Int64(int(sample["capturedAtMs"])) + 60_000, boardId: boardId,
    speedCentiKmh: int(sample["speedCentiKmh"]), batteryVoltageMv: int(sample["batteryVoltageMv"]),
    motorCurrentMa: 5_000, batteryCurrentMa: 2_000, dutyPermille: 200,
    odometerCm: Int64(int(sample["odometerCm"])) + 100, tempMosfetDeciC: 300, tempMotorDeciC: 350
  )
}
let currentNext = buildTelemetryBuckets(nextPoints).first!
let offset = Int64(int(historyFixture["olderRideOffsetMs"]))
let olderPoints = samples.map { sample in
  BucketTelemetryPoint(
    capturedAtMs: Int64(int(sample["capturedAtMs"])) - offset, boardId: boardId,
    speedCentiKmh: int(sample["speedCentiKmh"]), batteryVoltageMv: int(sample["batteryVoltageMv"]),
    motorCurrentMa: 5_000, batteryCurrentMa: 2_000, dutyPermille: 200,
    odometerCm: Int64(int(sample["odometerCm"])), tempMosfetDeciC: 300, tempMotorDeciC: 350
  )
}
let older = buildTelemetryBuckets(olderPoints).first!
try historyPool.write { db in
  for bucket in [current, currentNext, older] {
    try db.execute(sql: RecordingPersistenceSQL.upsertBucket, arguments: RecordingPersistenceSQL.bucketArguments(bucket))
  }
}
let firstPage = try history.getPage(["limit": int(historyFixture["pageSize"])])
try require((firstPage["sessions"] as! [[String: Any?]]).count == int(historyExpected["firstPageSessionCount"]), "first page count")
try require(firstPage["hasMore"] as? Bool == historyExpected["firstPageHasMore"] as? Bool, "first page hasMore")
let currentSession = (firstPage["sessions"] as! [[String: Any?]]).first!
try require(currentSession["startAtMs"] as? Int64 == Int64(int(historyExpected["currentStartAtMs"])), "current start")
try require(currentSession["endAtMs"] as? Int64 == Int64(int(historyExpected["currentEndAtMs"])), "current end")
try require(currentSession["sampleCount"] as? Int == int(historyExpected["currentSampleCount"]), "current samples")
try require(currentSession["distanceM"] as? Double == historyExpected["currentDistanceM"] as? Double, "current distance")
let secondPage = try history.getPage(["limit": int(historyFixture["pageSize"]), "cursorBeforeMs": firstPage["nextCursorBeforeMs"] as Any])
try require((secondPage["sessions"] as! [[String: Any?]]).count == int(historyExpected["secondPageSessionCount"]), "second page count")
try require(secondPage["hasMore"] as? Bool == historyExpected["secondPageHasMore"] as? Bool, "second page hasMore")
try require((secondPage["sessions"] as! [[String: Any?]]).first?["startAtMs"] as? Int64 == older.firstSampleAtMs, "older ride")
let currentStart = currentSession["startAtMs"] as! Int64
let fromCurrent = try history.getPage(["limit": 50, "fromMs": currentStart])
try require((fromCurrent["sessions"] as! [[String: Any?]]).map { $0["startAtMs"] as? Int64 } == [currentStart], "filter from")
try require(fromCurrent["hasMore"] as? Bool == false, "filter from stops at its start")
let beforeCurrent = try history.getPage(["limit": 50, "toMs": currentStart])
try require((beforeCurrent["sessions"] as! [[String: Any?]]).map { $0["startAtMs"] as? Int64 } == [older.firstSampleAtMs], "filter to")
try require((try history.getPage(["boardIds": ["other-board"]])["sessions"] as! [Any]).isEmpty, "filter board")
try require(try history.countRides([:]) == 2, "count all rides")
try require(try history.countRides(["fromMs": currentStart]) == 1, "count filtered rides")
try require(try history.countRides(["boardIds": [boardId]]) == 2, "count board rides")
try historyPool.write { db in
  try db.execute(
    sql: "INSERT INTO weather_observations (observed_at_ms, temperature_c, weather_code, gust_kmh, is_day) VALUES (?, 2, 0, NULL, 1)",
    arguments: [currentStart - 1]
  )
}
try require((try history.getPage(["weather": ["cold"]])["sessions"] as! [[String: Any?]]).map { $0["startAtMs"] as? Int64 } == [currentStart], "filter cold")
try require((try history.getPage(["weather": ["hot"]])["sessions"] as! [Any]).isEmpty, "filter hot")
try require(try history.countRides(["weather": ["clear", "rain", "cold"]]) == 1, "count weather rides")
try require(try history.countRides(["weather": ["rain", "cold"]]) == 0, "weather groups must all hold")
try historyPool.write { db in try db.execute(sql: "DELETE FROM weather_observations") }
let populatedStats = try profile.getProfileStatsSnapshot([:])
let total = populatedStats["total"] as! [String: Any?]
try require(total["rideCount"] as! Int == int(historyExpected["profileRideCount"]), "profile ride count")
try require(total["rideTimeMs"] as! Int64 == Int64(int(historyExpected["profileRideTimeMs"])), "profile ride time")
try require(total["distanceM"] as? Double == historyExpected["profileDistanceM"] as? Double, "profile distance")
try require(total["topSpeedKmh"] as? Double == historyExpected["profileTopSpeedKmh"] as? Double, "profile top speed")
try require(total["avgSpeedKmh"] as? Double == historyExpected["profileAvgSpeedKmh"] as? Double, "profile average speed")
try require((populatedStats["months"] as! [[String: Int]]).count == int(historyExpected["profileMonthCount"]), "profile months")
let withMonthStats = try profile.getProfileStatsSnapshot(["includeMonthStats": true])
let monthStats = withMonthStats["monthStats"] as! [[String: Any]]
let chartMonth = monthStats.first!
let chartStats = chartMonth["stats"] as! [String: Any?]
let originalMonth = populatedStats["selectedMonth"] as! [String: Int]
let originalMonthlyStats = populatedStats["monthly"] as! [String: Any?]
try require(monthStats.count == 1 && chartMonth["year"] as? Int == originalMonth["year"] &&
  chartMonth["month"] as? Int == originalMonth["month"], "chart month follows the snapshot calendar")
try require(chartStats["distanceM"] as? Double == originalMonthlyStats["distanceM"] as? Double, "chart uses monthly distance")
try require(chartStats["longestRideId"] as? String == originalMonthlyStats["longestRideId"] as? String, "chart keeps record ride IDs")
try require(populatedStats["monthStats"] == nil, "monthly series is opt-in")
let currentRideId = currentSession["id"] as! String
let olderRideId = (secondPage["sessions"] as! [[String: Any?]]).first!["id"] as! String
try require(total["longestRideId"] as? String == currentRideId, "longest ride id")
try require(try history.getSession(currentRideId)?["id"] as? String == currentRideId, "current ride by id")
try require(try history.getSession(olderRideId)?["id"] as? String == olderRideId, "older ride by id")
try require(try history.getSession("\(boardId):1:2") == nil, "missing ride by id")
let selectedMonth = populatedStats["selectedMonth"] as! [String: Int]
try require(selectedMonth["year"] == int(historyExpected["selectedYear"]), "selected year")
try require(selectedMonth["month"] == int(historyExpected["selectedMonth"]), "selected month")
let olderSession = (secondPage["sessions"] as! [[String: Any?]]).first!
let picked = try history.selectedRides(["filter": ["boardIds": [boardId]], "excludeIds": [currentRideId]])
try require(picked.map(\.fromMs) == [older.firstSampleAtMs], "selection minus unticked rides")
try require(picked.first?.name == olderSession["boardName"] as? String, "selection carries the Board name")
try require(try history.selectedRides(["rides": [["fromMs": 1, "toMs": 2, "name": "Fav"]]]) == [RideBatch.Item(fromMs: 1, toMs: 2, boardId: nil, name: "Fav")], "explicit selection")
let utc = TimeZone(secondsFromGMT: 0)!
let day = Int64(1_785_772_800_000)
let batch = [RideBatch.Item(fromMs: day, toMs: day + 1, boardId: nil, name: "Pint X"),
  RideBatch.Item(fromMs: day + 30_000, toMs: day + 40_000, boardId: nil, name: "Pint X"),
  RideBatch.Item(fromMs: day + 86_400_000, toMs: day + 86_400_001, boardId: nil, name: "Ł")]
let exportDir = FileManager.default.temporaryDirectory.appendingPathComponent("vescape-batch-\(UUID().uuidString)")
try FileManager.default.createDirectory(at: exportDir, withIntermediateDirectories: true)
var progress: [Int] = []
let zipped = try RideBatch.zip(directory: exportDir, items: batch, format: .csv, zone: utc, isCancelled: { false },
  onProgress: { done, _ in progress.append(done) }) { item, write in
  for _ in 0..<5_000 { try write("ride \(item.fromMs)\n") }
}
let zipURL = URL(string: zipped["uri"] as! String)!
try require(zipURL.lastPathComponent == "vescape-rides-2026-08-03_2026-08-04.zip", "zip named by day range")
try require(progress == [1, 2, 3], "progress per ride")
let unzipped = try ZipArchive.entries(from: Data(contentsOf: zipURL))
try require(Set(unzipped.keys) == ["2026-08-03_1600_Pint-X.csv", "2026-08-03_1600_Pint-X-2.csv", "2026-08-04_1600_ride.csv"], "entry names")
try require(unzipped["2026-08-03_1600_Pint-X-2.csv"] == Data(String(repeating: "ride \(day + 30_000)\n", count: 5_000).utf8), "entry content")
try require(RideBatch.zipName([batch[0]], zone: utc) == "vescape-rides-2026-08-03.zip", "zip named by day")
do {
  _ = try RideBatch.zip(directory: exportDir, items: batch, format: .csv, zone: utc, isCancelled: { true },
    onProgress: { _, _ in }) { _, write in try write("x") }
  throw Failure(description: "cancelled export finished")
} catch RideBatch.RideBatchError.cancelled {}
try require(try FileManager.default.contentsOfDirectory(atPath: exportDir.path).count == 1, "cancel leaves no archive")
try FileManager.default.removeItem(at: exportDir)
_ = try TelemetryMaintenancePersistence(writer: historyPool).deleteBoardRanges(
  [boardId: [TelemetryTimeRange(startMs: older.firstSampleAtMs, endMs: olderSession["endAtMs"] as! Int64)]])
try require(try history.countRides([:]) == 1, "bulk delete removes the ride")
try historyPool.write { db in try db.drop(table: "board_settings") }
do { _ = try historyPool.read(historyBatteryConfigs); throw Failure(description: "battery-config query failure became empty") } catch is DatabaseError {}
try historyPool.write { db in try db.drop(table: "boards") }
do { _ = try historyPool.read(historyBoardNames); throw Failure(description: "board-name query failure became empty") } catch is DatabaseError {}
do { _ = try history.getPage([:]); throw Failure(description: "history auxiliary query failure became empty") } catch is DatabaseError {}
try historyPool.write { db in try db.drop(table: "telemetry_minute_buckets") }
do { _ = try profile.getProfileStatsSnapshot([:]); throw Failure(description: "profile query failure became empty") } catch is DatabaseError {}
try historyPool.close()
try FileManager.default.removeItem(at: historyURL)

// @parity /modules/vescape-core/persistence-jvm/src/test/kotlin/expo/modules/vescapecore/telemetry/RideTrackPersistenceHostTest.kt `boardWritesKeepTheKeyTheTrackReferences`
// @parity /modules/vescape-core/persistence-jvm/src/test/kotlin/expo/modules/vescapecore/database/DatabaseMigrationMatrixHostTest.kt `v54RideTrackMovesToBoardKeyAndMintsOrphans`
do {
  let queue = try DatabaseQueue()
  try VescapeDatabase.migrator.migrate(queue)
  let boards = BoardSettingsPersistence(writer: queue)
  func boardA(_ name: String, _ bleId: String) -> PersistedBoard {
    PersistedBoard(id: "board-a", name: name, bleId: bleId, createdAt: 100, deletedAt: nil)
  }
  func fix(_ boardId: String?, _ at: Int64) -> RideTrackPoint {
    RideTrackPoint(boardId: boardId, fixAtMs: at, latitudeE7: 1, longitudeE7: 2, accuracyCm: 500,
      gpsSpeedCentiMps: nil, bearingCentiDeg: nil, altitudeCm: nil)
  }
  try boards.upsertBoard(PersistedBoard(id: "board-other", name: "Other", bleId: nil, createdAt: 50, deletedAt: nil), settings: [], deletedKeys: [])
  try boards.upsertBoard(boardA("A", "ble-1"), settings: [], deletedKeys: [])
  let key = try boards.board(id: "board-a")?.key
  try require(key != nil, "Board has no key")
  try queue.write { db in for point in [fix("board-a", 2000), fix(nil, 2500), fix("orphan", 2600)] { try insertRideTrackPoint(db, point) } }
  try boards.upsertBoard(boardA("Renamed", "ble-1"), settings: [], deletedKeys: [])
  try boards.upsertBoard(boardA("Renamed", "ble-2"), settings: [], deletedKeys: [])
  try require(try boards.board(id: "board-a").map { [$0.name, $0.bleId] } == ["Renamed", "ble-2"], "rename/re-link lost")
  try require(try boards.board(id: "board-a")?.key == key, "rename/re-link changed the Board key")
  try boards.tombstoneBoard(id: "board-a", deletedAt: 3000)
  try boards.upsertBoard(boardA("Renamed", "ble-2"), settings: [], deletedKeys: [])
  let tombstoned = try boards.board(id: "board-a")
  try require(tombstoned?.key == key && tombstoned?.deletedAt == 3000, "tombstone changed the Board key or was resurrected")
  try require(try boards.board(id: "orphan")?.deletedAt != nil, "orphan fix did not mint a tombstoned Board")
  try queue.read { db in
    func owners(_ rows: [Row]) -> [String?] { rows.map { $0["board_id"] as String? } }
    try require(owners(try fetchRideTrack(db, fromMs: 0, toMs: 10000, boardId: "board-a")) == ["board-a"], "track by Board")
    try require(owners(try fetchRideTrack(db, fromMs: 0, toMs: 10000, boardId: nil)) == ["board-a", nil, "orphan"], "track for all Boards")
    try require(try rideExportTrackPage(db, fromMs: 0, toMs: 10000, boardId: "board-missing", afterMs: -1, afterId: 0).isEmpty,
      "an unknown Board matched the unowned track")
    try require(try rideExportTrackPage(db, fromMs: 0, toMs: 10000, boardId: nil, afterMs: -1, afterId: 0).map { $0["fix_at_ms"] as Int64 } == [2500],
      "unowned export page")
  }

  let v54 = try DatabaseQueue()
  try VescapeDatabase.migrator.migrate(v54, upTo: "v54_shared_schema")
  try v54.write { db in
    try db.execute(sql: "INSERT INTO boards (id,name,created_at) VALUES ('board-b','B',200),('board-a','A',100)")
    try db.execute(sql: "INSERT INTO boards (id,name,created_at,deleted_at) VALUES ('board-gone','Gone',300,400)")
    try db.execute(sql: "INSERT INTO ride_track_points (id,board_id,fix_at_ms,latitude_e7,longitude_e7,accuracy_cm) VALUES (7,'board-a',1000,1,2,300),(9,'board-gone',2000,3,4,NULL),(11,NULL,3000,5,6,500),(13,'replay:orphan',4000,7,8,NULL),(15,'replay:orphan',5000,9,9,NULL)")
    try db.execute(sql: "INSERT INTO telemetry_frames (captured_at_ms,elapsed_realtime_ms,board_id,flags,changed_mask_1,changed_mask_2) VALUES (6000,1,'frame-orphan',0,0,0),(500,1,'board-b',0,0,0)")
  }
  try VescapeDatabase.migrator.migrate(v54)
  try v54.read { db in
    try requireSharedSchema("v55-board-key", db, root: root)
    try require(try String.fetchOne(db, sql: "SELECT group_concat(id||':'||key, ',') FROM (SELECT * FROM boards WHERE key <= 3 ORDER BY key)") == "board-a:1,board-b:2,board-gone:3", "v55 keys follow creation order")
    try require(try String.fetchOne(db, sql: "SELECT id||'|'||name||'|'||created_at||'|'||deleted_at||'|'||IFNULL(ble_id,'') FROM boards WHERE id='replay:orphan'") == "replay:orphan|VESC Board|4000|5000|", "v55 track orphan mint")
    try require(try String.fetchOne(db, sql: "SELECT id||'|'||created_at||'|'||deleted_at FROM boards WHERE id='frame-orphan'") == "frame-orphan|6000|6000", "v55 frame orphan mint")
    try require(try String.fetchOne(db, sql: "SELECT group_concat(t.id||':'||IFNULL(b.id,'-')||':'||t.fix_at_ms||':'||IFNULL(t.accuracy_cm,'-'), ',') FROM (SELECT * FROM ride_track_points ORDER BY id) t LEFT JOIN boards b ON b.key=t.board_key")
      == "7:board-a:1000:300,9:board-gone:2000:-,11:-:3000:500,13:replay:orphan:4000:-,15:replay:orphan:5000:-", "v55 track owners")
    try require(try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM pragma_foreign_key_check('ride_track_points')") == 0, "v55 foreign key")
  }
}

let boardFixtureURL = root.appendingPathComponent("shared/board-settings-persistence-contract.json")
let boardFixture = try JSONSerialization.jsonObject(with: Data(contentsOf: boardFixtureURL)) as! [String: Any]
try require(boardFixture["scenario"] as? String == "board-settings-close-reopen", "unknown Board/settings scenario")
let boardValues = boardFixture["board"] as! [String: Any]
let settingValues = boardFixture["setting"] as! [String: Any]
let boardURL = FileManager.default.temporaryDirectory.appendingPathComponent("vescape-board-settings-\(UUID().uuidString).db")
var boardQueue: DatabaseQueue? = try DatabaseQueue(path: boardURL.path)
try VescapeDatabase.migrator.migrate(boardQueue!)
var boardPersistence = BoardSettingsPersistence(writer: boardQueue!)
let contractBoardId = boardValues["id"] as! String
let contractCreatedAt = Int64(int(boardValues["createdAt"]))
try boardPersistence.upsertBoard(
  PersistedBoard(id: contractBoardId, name: boardValues["name"] as! String, bleId: "AA:BB", createdAt: contractCreatedAt, deletedAt: nil),
  settings: [PersistedBoardSetting(boardId: contractBoardId, key: "description", valueJson: "\"\(boardValues["description"] as! String)\"", updatedAt: contractCreatedAt)],
  deletedKeys: []
)
try boardQueue!.write { db in
  try db.execute(sql: "INSERT INTO board_config_values (board_id, refloat_base_version, values_json, captured_at) VALUES (?, ?, ?, ?)", arguments: ["delete-rollback", "1.0", "{}", contractCreatedAt])
  try db.execute(sql: "INSERT INTO board_config_change_notices (board_id, detected_at, diffs_json) VALUES (?, ?, ?)", arguments: ["delete-rollback", contractCreatedAt, "[]"])
}
try boardPersistence.saveSetting(PersistedAppSetting(key: settingValues["key"] as! String, valueJson: settingValues["valueJson"] as! String, updatedAt: contractCreatedAt))
try boardPersistence.upsertBoard(
  PersistedBoard(id: contractBoardId, name: boardValues["renamed"] as! String, bleId: "AA:BB", createdAt: contractCreatedAt, deletedAt: nil),
  settings: [], deletedKeys: []
)
try boardPersistence.saveSetting(PersistedAppSetting(key: settingValues["key"] as! String, valueJson: settingValues["updatedValueJson"] as! String, updatedAt: contractCreatedAt + 1))
let unitFixture = boardFixture["units"] as! [String: Any]
let metricDefault = unitFixture["default"] as! String
try require(validDistanceUnit(nil) ?? "km" == metricDefault, "units metric default")
for invalid in unitFixture["invalid"] as! [Any] {
  try require(validDistanceUnit(invalid) == nil, "invalid units accepted")
}
try boardPersistence.saveSetting(.init(key: "distanceUnit", valueJson: "\"\(validDistanceUnit(unitFixture["selected"])!)\"", updatedAt: contractCreatedAt))
let clockFixture = boardFixture["timeFormat"] as! [String: Any]
let clockDefault = clockFixture["default"] as! String
try require(validTimeFormat(nil) ?? "24h" == clockDefault, "clock default")
for invalid in clockFixture["invalid"] as! [Any] {
  try require(validTimeFormat(invalid) == nil, "invalid time format accepted")
}
try boardPersistence.saveSetting(.init(key: "timeFormat", valueJson: "\"\(validTimeFormat(clockFixture["selected"])!)\"", updatedAt: contractCreatedAt))
let dateFixture = boardFixture["dateFormat"] as! [String: Any]
let dateDefault = dateFixture["default"] as! String
try require(validDateFormat(nil) ?? "dmy" == dateDefault, "date default")
for invalid in dateFixture["invalid"] as! [Any] {
  try require(validDateFormat(invalid) == nil, "invalid date format accepted")
}
try boardPersistence.saveSetting(.init(key: "dateFormat", valueJson: "\"\(validDateFormat(dateFixture["selected"])!)\"", updatedAt: contractCreatedAt))
let rerouteFixture = boardFixture["navigationReroute"] as! [String: Any]
let rerouteKey = rerouteFixture["key"] as! String
let rerouteDefault = rerouteFixture["default"] as! Double
try boardPersistence.saveSetting(.init(key: rerouteKey, valueJson: String(rerouteFixture["selected"] as! Double), updatedAt: contractCreatedAt))
let trailFixture = boardFixture["telemetryTrail"] as! [String: Any]
let trailKey = trailFixture["key"] as! String
let trailDefault = trailFixture["default"] as! Bool
try boardPersistence.saveSetting(.init(key: trailKey, valueJson: String(trailFixture["selected"] as! Bool), updatedAt: contractCreatedAt))
try boardQueue!.close()
boardQueue = try DatabaseQueue(path: boardURL.path)
boardPersistence = BoardSettingsPersistence(writer: boardQueue!)
let reopenedClock = try boardPersistence.settings(defaults: ["timeFormat": clockDefault])
try require(reopenedClock["timeFormat"] as? String == clockFixture["selected"] as? String, "time format survives reopen")
try boardPersistence.deleteSetting("timeFormat")
let defaultClock = try boardPersistence.settings(defaults: ["timeFormat": clockDefault])
try require(defaultClock["timeFormat"] as? String == clockDefault, "time format returns to 24h default")
let reopenedDate = try boardPersistence.settings(defaults: ["dateFormat": dateDefault])
try require(reopenedDate["dateFormat"] as? String == dateFixture["selected"] as? String, "date format survives reopen")
try boardPersistence.deleteSetting("dateFormat")
let defaultDate = try boardPersistence.settings(defaults: ["dateFormat": dateDefault])
try require(defaultDate["dateFormat"] as? String == dateDefault, "date format returns to dmy default")
let reopenedReroute = try boardPersistence.settings(defaults: [rerouteKey: rerouteDefault])
try require(reopenedReroute[rerouteKey] as? Double == rerouteFixture["selected"] as? Double, "reroute threshold survives reopen")
try boardPersistence.deleteSetting(rerouteKey)
let defaultReroute = try boardPersistence.settings(defaults: [rerouteKey: rerouteDefault])
try require(defaultReroute[rerouteKey] as? Double == rerouteDefault, "reroute threshold returns to default")
let reopenedTrail = try boardPersistence.settings(defaults: [trailKey: trailDefault])
try require(reopenedTrail[trailKey] as? Bool == trailFixture["selected"] as? Bool, "watch trail false survives reopen")
try boardPersistence.deleteSetting(trailKey)
let defaultTrail = try boardPersistence.settings(defaults: [trailKey: trailDefault])
try require(defaultTrail[trailKey] as? Bool == trailDefault, "watch trail returns to enabled default")
let reopenedUnits = try boardPersistence.settings(defaults: ["distanceUnit": metricDefault])
try require(reopenedUnits["distanceUnit"] as? String == unitFixture["selected"] as? String, "units survive reopen")
try boardPersistence.deleteSetting("distanceUnit")
let defaultUnits = try boardPersistence.settings(defaults: ["distanceUnit": metricDefault])
try require(defaultUnits["distanceUnit"] as? String == metricDefault, "units return to metric default")
let reopenedBoards = try boardPersistence.liveBoards()
let reopenedBoardSettings = try boardPersistence.boardSettings(ids: [contractBoardId])
let reopenedSettings = try boardPersistence.settings()
try require(reopenedBoards.first?.name == boardValues["renamed"] as? String, "Board rename/reopen")
try require(reopenedBoardSettings.first?.valueJson == "\"\(boardValues["description"] as! String)\"", "Board setting reopen")
try require(reopenedSettings.first { $0.key == settingValues["key"] as! String }?.valueJson == settingValues["updatedValueJson"] as? String, "setting update/reopen")
try boardPersistence.deleteSetting(settingValues["key"] as! String)
let absentSettings = try boardPersistence.settings()
try require(absentSettings.isEmpty, "absent setting must remain absent for default projection")
let defaultedSettings = try boardPersistence.settings(defaults: [settingValues["key"] as! String: "system"])
try require(defaultedSettings[settingValues["key"] as! String] as? String == "system", "absent setting default")
try boardPersistence.saveSetting(PersistedAppSetting(key: settingValues["key"] as! String, valueJson: settingValues["malformedValueJson"] as! String, updatedAt: contractCreatedAt + 2))
do { _ = try boardPersistence.settings(defaults: [settingValues["key"] as! String: "system"]); throw Failure(description: "malformed setting became default") } catch is CocoaError {}
try boardPersistence.deleteSetting(settingValues["key"] as! String)
try boardPersistence.tombstoneBoard(id: contractBoardId, deletedAt: contractCreatedAt + 2)
let liveAfterDelete = try boardPersistence.liveBoards()
let tombstone = try boardPersistence.board(id: contractBoardId)
let boardSettingsAfterDelete = try boardPersistence.boardSettings(ids: [contractBoardId])
try require(liveAfterDelete.isEmpty, "tombstoned Board visible")
try require(tombstone?.id == contractBoardId, "tombstone identity lost")
try require(boardSettingsAfterDelete.isEmpty, "tombstone retained settings")
try boardQueue!.write { db in
  try db.execute(sql: "CREATE TRIGGER fail_board_setting BEFORE INSERT ON board_settings BEGIN SELECT RAISE(FAIL, 'deterministic failure'); END")
}
do {
  try boardPersistence.upsertBoard(
    PersistedBoard(id: "rollback", name: "Must Roll Back", bleId: nil, createdAt: contractCreatedAt, deletedAt: nil),
    settings: [PersistedBoardSetting(boardId: "rollback", key: "description", valueJson: "\"fail\"", updatedAt: contractCreatedAt)],
    deletedKeys: []
  )
  throw Failure(description: "failed Board save reported success")
} catch is DatabaseError {}
let rolledBackBoard = try boardPersistence.board(id: "rollback")
try require(rolledBackBoard == nil, "failed Board transaction did not roll back")
try boardQueue!.write { db in
  try db.execute(sql: "DROP TRIGGER fail_board_setting")
  try db.execute(sql: "CREATE TRIGGER fail_board_tombstone BEFORE UPDATE ON boards WHEN NEW.deleted_at IS NOT NULL BEGIN SELECT RAISE(FAIL, 'late delete failure'); END")
}
try boardPersistence.upsertBoard(
  PersistedBoard(id: "delete-rollback", name: "Keep", bleId: nil, createdAt: contractCreatedAt, deletedAt: nil),
  settings: [PersistedBoardSetting(boardId: "delete-rollback", key: "description", valueJson: "\"keep\"", updatedAt: contractCreatedAt)],
  deletedKeys: []
)
do { try boardPersistence.tombstoneBoard(id: "delete-rollback", deletedAt: contractCreatedAt + 3); throw Failure(description: "failed Board delete reported success") } catch is DatabaseError {}
let deleteRollbackBoard = try boardPersistence.board(id: "delete-rollback")
let deleteRollbackSettings = try boardPersistence.boardSettings(ids: ["delete-rollback"])
try require(deleteRollbackBoard?.deletedAt == nil, "failed Board delete kept tombstone")
try require(deleteRollbackSettings.count == 1, "failed Board delete removed settings")
let preservedConfig = try boardQueue!.read { db in try String.fetchOne(db, sql: "SELECT values_json FROM board_config_values WHERE board_id = ?", arguments: ["delete-rollback"]) }
let preservedNotice = try boardQueue!.read { db in try String.fetchOne(db, sql: "SELECT diffs_json FROM board_config_change_notices WHERE board_id = ?", arguments: ["delete-rollback"]) }
try require(preservedConfig == "{}", "failed Board delete removed config values")
try require(preservedNotice == "[]", "failed Board delete removed config notice")
try boardQueue!.write { db in
  try db.execute(sql: "DROP TRIGGER fail_board_tombstone")
  try db.drop(table: "app_settings")
}
do { _ = try boardPersistence.settings(); throw Failure(description: "settings query failure became defaults") } catch is DatabaseError {}
try boardQueue!.close()
try FileManager.default.removeItem(at: boardURL)

let favoriteFixtureURL = root.appendingPathComponent("shared/favorite-persistence-contract.json")
let favoriteFixture = try JSONSerialization.jsonObject(with: Data(contentsOf: favoriteFixtureURL)) as! [String: Any]
try require(favoriteFixture["scenario"] as? String == "favorite-create-rename-trim-delete-reopen", "unknown Favorite scenario")
let favoriteInput = favoriteFixture["input"] as! [String: Any]
let favoriteExpected = favoriteFixture["expected"] as! [String: Any]
let favoriteURL = FileManager.default.temporaryDirectory.appendingPathComponent("vescape-favorite-\(UUID().uuidString).db")
var favoriteQueue: DatabaseQueue? = try DatabaseQueue(path: favoriteURL.path)
try VescapeDatabase.migrator.migrate(favoriteQueue!)
var favoriteStore = FavoriteStore(dbWriter: favoriteQueue!)
let favoriteId = favoriteInput["id"] as! String
let favoriteCreatedAt = Int64(int(favoriteInput["startMs"]))
let favoriteSamples = favoriteInput["samples"] as! [[String: Any]]
let favoritePoints = favoriteSamples.map { sample in
  BucketTelemetryPoint(
    capturedAtMs: Int64(int(sample["capturedAtMs"])), boardId: nil,
    speedCentiKmh: int(sample["speedCentiKmh"]), batteryVoltageMv: 80_000,
    motorCurrentMa: 0, batteryCurrentMa: 0, dutyPermille: 100,
    odometerCm: Int64(int(sample["odometerCm"])), tempMosfetDeciC: 300, tempMotorDeciC: 300
  )
}
let contractSummary = buildFavoriteSummary(buildTelemetryBuckets(favoritePoints))
try require(contractSummary.sampleCount == int(favoriteExpected["sampleCount"]), "Favorite derived sample count")
try require(contractSummary.distanceCm == Int64(int(favoriteExpected["distanceCm"])), "Favorite derived distance")
try require(contractSummary.avgSpeedCentiKmh == int(favoriteExpected["avgSpeedCentiKmh"]), "Favorite derived average")
let createdRange = TelemetryTimeRange(startMs: Int64(int(favoriteInput["startMs"])), endMs: Int64(int(favoriteInput["endMs"])))
let createdFavorite = try persistFavorite(store: favoriteStore, existingId: nil, range: createdRange, boardId: favoriteInput["boardId"] as? String, name: favoriteInput["name"] as? String, nowMs: favoriteCreatedAt, newId: { favoriteId }) { requested, owner in
  try require(requested == createdRange, "Favorite create query range")
  try require(owner == favoriteInput["boardId"] as? String, "Favorite create Board")
  return contractSummary
}!
let trimmedRange = TelemetryTimeRange(startMs: Int64(int(favoriteInput["trimmedStartMs"])), endMs: Int64(int(favoriteInput["trimmedEndMs"])))
let updatedFavorite = try persistFavorite(store: favoriteStore, existingId: favoriteId, range: trimmedRange, boardId: nil, name: favoriteInput["renamed"] as? String, nowMs: createdFavorite.updatedAtMs + 1, newId: { fatalError("must preserve id") }) { requested, owner in
  try require(requested == trimmedRange, "Favorite trim query range")
  try require(owner == favoriteInput["boardId"] as? String, "Favorite trim Board")
  return contractSummary
}
try require(updatedFavorite?.id == favoriteId, "Favorite rename/trim")
try require(updatedFavorite?.boardId == favoriteInput["boardId"] as? String, "Favorite trim ownership")
let conflictingFavorite = try persistFavorite(store: favoriteStore, existingId: favoriteId, range: trimmedRange, boardId: "conflicting-board", name: favoriteInput["renamed"] as? String, nowMs: createdFavorite.updatedAtMs + 2, newId: { fatalError("must preserve id") }) { _, owner in
  try require(owner == favoriteInput["boardId"] as? String, "Favorite conflicting Board ignored")
  return contractSummary
}
try require(conflictingFavorite?.boardId == favoriteInput["boardId"] as? String, "Favorite conflicting ownership preserved")
let ownerless = try persistFavorite(store: favoriteStore, existingId: nil, range: createdRange, boardId: nil, name: nil, nowMs: favoriteCreatedAt, newId: { "ownerless-favorite" }) { _, owner in
  try require(owner == nil, "Favorite ownerless create")
  return contractSummary
}!
let ownerlessUpdated = try persistFavorite(store: favoriteStore, existingId: ownerless.id, range: trimmedRange, boardId: "conflicting-board", name: nil, nowMs: favoriteCreatedAt + 1, newId: { fatalError("must preserve id") }) { _, owner in
  try require(owner == nil, "Favorite ownerless update")
  return contractSummary
}
try require(ownerlessUpdated?.boardId == nil, "Favorite ownerless ownership preserved")
_ = try favoriteStore.delete(ownerless.id)
try favoriteQueue!.close()
favoriteQueue = try DatabaseQueue(path: favoriteURL.path)
favoriteStore = FavoriteStore(dbWriter: favoriteQueue!)
let reopenedFavorite = try favoriteStore.list().first
try require(reopenedFavorite?.id == favoriteId, "Favorite reopen identity")
try require(reopenedFavorite?.name == favoriteInput["renamed"] as? String, "Favorite reopen name")
try require(reopenedFavorite?.startMs == Int64(int(favoriteInput["trimmedStartMs"])), "Favorite reopen range")
try require(reopenedFavorite?.summary.sampleCount == int(favoriteExpected["sampleCount"]), "Favorite reopen summary")
let protectedFavoriteRange = expandTelemetryRangeToBuckets(TelemetryTimeRange(startMs: reopenedFavorite!.startMs, endMs: reopenedFavorite!.endMs))
let deletableAroundFavorite = subtractProtectedTelemetryRanges(
  deleteRange: TelemetryTimeRange(startMs: 0, endMs: 120_000), protectedRanges: [protectedFavoriteRange]
)
try require(deletableAroundFavorite.allSatisfy { $0.endMs < protectedFavoriteRange.startMs || $0.startMs > protectedFavoriteRange.endMs }, "Favorite pin allowed deletion")
try favoriteQueue!.write { db in
  try db.execute(sql: "INSERT INTO favorite_media (id, favorite_id, mime_type, media_kind, byte_count, content_hash, created_at) VALUES ('owned-media', ?, 'image/jpeg', 'photo', 1, '00', ?)", arguments: [favoriteId, favoriteCreatedAt])
  try db.execute(sql: "CREATE TRIGGER fail_favorite_delete BEFORE DELETE ON favorites BEGIN SELECT RAISE(FAIL, 'late Favorite delete failure'); END")
}
do { _ = try favoriteStore.delete(favoriteId); throw Failure(description: "failed Favorite delete reported success") } catch is DatabaseError {}
let retainedMedia = try favoriteQueue!.read { db in try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM favorite_media WHERE favorite_id = ?", arguments: [favoriteId]) }
try require(retainedMedia == 1, "failed Favorite delete removed media manifest")
try favoriteQueue!.write { db in try db.execute(sql: "DROP TRIGGER fail_favorite_delete") }
let deletedFavorite = try favoriteStore.delete(favoriteId)
try require(deletedFavorite, "Favorite delete")
let remainingFavorites = try favoriteStore.list()
try require(remainingFavorites.isEmpty, "Favorite deleted row reopened")
let mediaRoot = FileManager.default.temporaryDirectory.appendingPathComponent("vescape-favorite-media-\(UUID().uuidString)", isDirectory: true)
let mediaDirectory = mediaRoot.appendingPathComponent("preserved", isDirectory: true)
let preservedMedia = mediaDirectory.appendingPathComponent("existing.jpg")
try FileManager.default.createDirectory(at: mediaDirectory, withIntermediateDirectories: true)
try Data([1, 2, 3]).write(to: preservedMedia)
let mediaStore = FavoriteMediaStore(dbWriter: favoriteQueue!, rootURL: mediaRoot)
try favoriteQueue!.write { db in try db.drop(table: "favorite_media") }
do { try mediaStore.reconcile(favoriteId: "preserved"); throw Failure(description: "Favorite Media lookup failure became empty") } catch is DatabaseError {}
try require(FileManager.default.fileExists(atPath: preservedMedia.path), "failed Favorite Media lookup deleted file")
try FileManager.default.removeItem(at: mediaRoot)
try favoriteQueue!.close()
try FileManager.default.removeItem(at: favoriteURL)

let tuneURL = FileManager.default.temporaryDirectory.appendingPathComponent("vescape-tune-contract-\(UUID().uuidString).db")
let tuneAlertFixtureURL = root.appendingPathComponent("shared/tune-alert-persistence-contract.json")
let tuneAlertFixture = try JSONSerialization.jsonObject(with: Data(contentsOf: tuneAlertFixtureURL)) as! [String: Any]
try require(tuneAlertFixture["scenario"] as? String == "tune-history-alert-close-reopen-rollback", "unknown Tune/Alert scenario")
let tuneAlertBoardId = tuneAlertFixture["boardId"] as! String
let tuneValues = tuneAlertFixture["profile"] as! [String: Any]
let alertValues = tuneAlertFixture["alert"] as! [String: Any]
let tuneAlertExpected = tuneAlertFixture["expected"] as! [String: Any]
var tuneQueue: DatabaseQueue? = try DatabaseQueue(path: tuneURL.path)
try VescapeDatabase.migrator.migrate(tuneQueue!)
var tuneStore = TuneProfileStore(dbWriter: tuneQueue!)
let tune = try tuneStore.createProfile(boardId: tuneAlertBoardId, name: tuneValues["name"] as! String, fields: ["kp": 1], refloatBaseVersion: tuneValues["refloatBaseVersion"] as! String)
let tuneId = tune["id"] as! String
let tuneCompatibilityFixture = tuneAlertFixture["compatibility"] as! [String: Any]
let storedTuneVersions = tuneCompatibilityFixture["storedVersions"] as! [String]
try tuneQueue!.write { db in
  for (index, version) in storedTuneVersions.enumerated() {
    try db.execute(sql: "INSERT INTO tune_profiles (id,board_id,refloat_base_version,name,fields_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?)", arguments: ["compat-\(index)", "compat-board", version, "Retained tune", "{\"kp\":27}", index, index])
  }
}
_ = try tuneStore.saveProfile(profileId: tuneId, fields: ["kp": 2])
var alertPersistence = AlertRulePersistence(writer: tuneQueue!)
try alertPersistence.save(PersistedAlertRule(boardId: tuneAlertBoardId, id: alertValues["id"] as! String, controlId: alertValues["controlId"] as! String, threshold: alertValues["threshold"] as! Double, thresholdMax: nil, enabled: true, spec: alertValues["spec"] as! String, createdAt: 1, repeatEverySeconds: nil, thresholdKind: "fixed", configFieldId: nil, thresholdOffset: nil, thresholdMaxOffset: nil))
try alertPersistence.setEnabled(boardId: tuneAlertBoardId, id: alertValues["id"] as! String, enabled: false)
try tuneQueue!.close()
tuneQueue = try DatabaseQueue(path: tuneURL.path)
tuneStore = TuneProfileStore(dbWriter: tuneQueue!)
alertPersistence = AlertRulePersistence(writer: tuneQueue!)
for version in tuneCompatibilityFixture["requestVersions"] as! [String] {
  let visible = try tuneStore.getTuneProfiles("compat-board", refloatBaseVersion: version)
  try require(visible.count == int(tuneCompatibilityFixture["visibleCount"]), "patch/suffix profiles remain visible after reopen")
  try require(Set(visible.map { $0["id"] as! String }) == Set((0...3).map { "compat-\($0)" }), "only same major/minor profiles")
  let otherBoard = try tuneStore.getTuneProfiles("other-board", refloatBaseVersion: version)
  try require(otherBoard.isEmpty, "compatibility retains board ownership")
}
let historicalTune = try tuneStore.getTuneProfile("compat-2")
try require(historicalTune?["refloatBaseVersion"] as? String == "1.2.7-postfix", "retained key preserved")
for index in 0...2 { try tuneStore.deleteProfile(profileId: "compat-\(index)") }
var lastCompatibleDeleteFailed = false
do { try tuneStore.deleteProfile(profileId: "compat-3") } catch { lastCompatibleDeleteFailed = true }
try require(lastCompatibleDeleteFailed, "last major/minor profile protected")
let reopenedTune = try tuneStore.getTuneProfile(tuneId)
try require(reopenedTune?["boardId"] as? String == tuneAlertBoardId, "Tune Profile ownership/reopen")
try require((reopenedTune?["fields"] as? [String: Any])?["kp"] as? Int == 2, "Tune Profile values/reopen")
let reopenedAlerts = try alertPersistence.rules(boardId: tuneAlertBoardId, reportPresetFailure: unexpectedPresetFailure).filter { !AlertPresetPersistence.isPresetId($0.id) }
try require(reopenedAlerts.count == int(tuneAlertExpected["alertCount"]), "Alert count/reopen")
try require(reopenedAlerts.first?.id == alertValues["id"] as? String, "Alert identity/reopen")
try require(reopenedAlerts.first?.enabled == tuneAlertExpected["alertEnabled"] as? Bool, "Alert update/reopen")
let absentTune = try tuneStore.getTuneProfile("absent")
try require(absentTune == nil, "absent Tune Profile")
try tuneQueue!.write { db in
  try db.execute(sql: "CREATE TRIGGER fail_tune_update BEFORE UPDATE ON tune_profiles BEGIN SELECT RAISE(FAIL, 'late Tune failure'); END")
}
do { _ = try tuneStore.saveProfile(profileId: tuneId, fields: ["kp": 3]); throw Failure(description: "failed Tune save reported success") } catch is DatabaseError {}
try tuneQueue!.write { db in
  try db.execute(sql: "DROP TRIGGER fail_tune_update")
  try db.execute(sql: "UPDATE tune_profiles SET fields_json = 'not-json' WHERE id = ?", arguments: [tuneId])
}
var malformedTuneFailed = false
do { _ = try tuneStore.getTuneProfile(tuneId) } catch { malformedTuneFailed = true }
try require(malformedTuneFailed, "malformed Tune became empty")
try tuneQueue!.write { db in try db.drop(table: "alerts") }
var alertQueryFailed = false
do { _ = try alertPersistence.rules(boardId: tuneAlertBoardId, reportPresetFailure: unexpectedPresetFailure) } catch { alertQueryFailed = true }
try require(alertQueryFailed, "Alert query failure became empty")
try tuneQueue!.close()
try FileManager.default.removeItem(at: tuneURL)

let migrationManifest = try JSONSerialization.jsonObject(
  with: Data(contentsOf: root.appendingPathComponent("shared/migration-fixture-manifest.json"))
) as! [String: Any]
let grdbManifest = migrationManifest["grdb"] as! [String: Any]
let migrationIdentifiers = VescapeDatabase.migrator.migrations
try require(
  Set(grdbManifest["migrationIdentifiers"] as! [String]) == Set(migrationIdentifiers),
  "shared GRDB migration manifest differs from production registry"
)
let freshSchemaQueue = try DatabaseQueue()
try VescapeDatabase.migrator.migrate(freshSchemaQueue)
try freshSchemaQueue.read { db in try requireSharedSchema("fresh", db, root: root) }
let schemaFileTables = try JSONSerialization.jsonObject(
  with: Data(contentsOf: root.appendingPathComponent("schema/database.json"))
) as! [String: [String: Any]]
try require(Set(schemaFileTables["tables"]!.keys) == sharedDatabaseTables, "sharedDatabaseTables differs from schema/database.json")
for start in migrationIdentifiers {
  let migrationQueue = try DatabaseQueue()
  try VescapeDatabase.migrator.migrate(migrationQueue, upTo: start)
  let available = try migrationQueue.write { db -> (tune: Bool, favorite: Bool, config: Bool) in
    try db.execute(sql: "INSERT INTO boards (id,name,ble_id,created_at) VALUES ('matrix-board','Matrix Board','matrix-ble',100)")
    try db.execute(sql: "INSERT INTO app_settings (key,value_json,updated_at) VALUES ('matrix-setting','\"preserved\"',101)")
    let soundColumn = try db.columns(in: "alerts").contains { $0.name == "spec" } ? "spec" : "sound_type"
    try db.execute(sql: "INSERT INTO alerts (board_id,id,control_id,threshold,enabled,\(soundColumn),created_at) VALUES ('matrix-board','matrix-alert','speed',24.5,1,'beep',102)")
    let frameColumns = try db.columns(in: "telemetry_frames").map(\.name)
    if frameColumns.contains("board_id") {
      try db.execute(sql: "INSERT INTO telemetry_frames (captured_at_ms,elapsed_realtime_ms,board_id,flags,changed_mask_1,changed_mask_2,speed_centi_kmh) VALUES (1000,10,'matrix-board',1,1,0,2468)")
    } else {
      try db.execute(sql: "INSERT INTO telemetry_frames (captured_at_ms,elapsed_realtime_ms,device_id,device_name,flags,changed_mask_1,changed_mask_2,speed_centi_kmh) VALUES (1000,10,'matrix-ble','Matrix Board',1,1,0,2468)")
    }
    let hasTune = try db.tableExists("tune_profiles")
    if hasTune {
      let columns = try db.columns(in: "tune_profiles").map(\.name)
      var names = ["id", "board_id", "name", "fields_json", "created_at", "updated_at"]
      var values = ["'matrix-tune'", "'matrix-board'", "'Matrix Tune'", "'{}'", "103", "104"]
      if columns.contains("icon") { names.append("icon"); values.append("'gauge'") }
      if columns.contains("color") { names.append("color"); values.append("'orange'") }
      if columns.contains("refloat_base_version") { names.append("refloat_base_version"); values.append("'2.0'") }
      try db.execute(sql: "INSERT INTO tune_profiles (\(names.joined(separator: ","))) VALUES (\(values.joined(separator: ",")))")
    }
    let hasFavorite = try db.tableExists("favorites")
    if hasFavorite {
      try db.execute(sql: "INSERT INTO favorites (id,board_id,name,start_ms,end_ms,created_at,updated_at,sample_count,gps_point_count,moving_duration_ms,avg_speed_centi_kmh,max_speed_centi_kmh,battery_used_wh_milli) VALUES ('matrix-favorite','matrix-board','Matrix Favorite',900,1100,105,106,1,0,100,2400,2468,2)")
    }
    let hasConfig = try db.tableExists("board_config_values")
    if hasConfig {
      try db.execute(sql: "INSERT INTO board_config_values (board_id, refloat_base_version, values_json, captured_at) VALUES ('matrix-board','2.0','{\"motor_current_max\":55.5}',107)")
    }
    return (hasTune, hasFavorite, hasConfig)
  }
  try VescapeDatabase.migrator.migrate(migrationQueue)
  try migrationQueue.read { db in
    let boardName = try String.fetchOne(db, sql: "SELECT name FROM boards WHERE id='matrix-board'")
    let settingValue = try String.fetchOne(db, sql: "SELECT value_json FROM app_settings WHERE key='matrix-setting'")
    let speed = try Int.fetchOne(db, sql: "SELECT speed_centi_kmh FROM telemetry_frames WHERE captured_at_ms=1000")
    let frameBoard = try String.fetchOne(db, sql: "SELECT board_id FROM telemetry_frames WHERE captured_at_ms=1000")
    let alertId = try String.fetchOne(db, sql: "SELECT id FROM alerts WHERE id='matrix-alert'")
    try require(boardName == "Matrix Board", "\(start) lost Board")
    try require(settingValue == "\"preserved\"", "\(start) lost setting")
    try require(speed == 2468, "\(start) lost telemetry")
    try require(frameBoard == "matrix-board", "\(start) lost telemetry owner")
    try require(alertId == "matrix-alert", "\(start) lost Alert Rule")
    if available.tune { let value = try String.fetchOne(db, sql: "SELECT name FROM tune_profiles WHERE id='matrix-tune'"); try require(value == "Matrix Tune", "\(start) lost Tune Profile") }
    if available.favorite { let value = try String.fetchOne(db, sql: "SELECT name FROM favorites WHERE id='matrix-favorite'"); try require(value == "Matrix Favorite", "\(start) lost Favorite") }
    if available.config { let value = try String.fetchOne(db, sql: "SELECT values_json FROM board_config_values WHERE board_id='matrix-board'"); try require(value == "{\"motor_current_max\":55.5}", "\(start) lost config") }
    let ledger = try VescapeDatabase.migrator.appliedIdentifiers(db)
    try require(ledger == Set(migrationIdentifiers), "\(start) final ledger")
    try requireSharedSchema("migrated-from-\(start)", db, root: root)
  }
  try migrationQueue.close()
}

let authenticV1 = try DatabaseQueue()
try VescapeDatabase.migrator.migrate(authenticV1, upTo: "v1")
try authenticV1.write { db in
  try db.execute(sql: "DROP TABLE alerts")
  try db.execute(sql: "CREATE TABLE alerts (id TEXT NOT NULL PRIMARY KEY,control_id TEXT NOT NULL,threshold REAL NOT NULL,threshold_max REAL,enabled INTEGER NOT NULL,sound_type TEXT NOT NULL,created_at INTEGER NOT NULL,source TEXT)")
  try db.execute(sql: "ALTER TABLE telemetry_frames ADD COLUMN fault_code INTEGER")
  try db.execute(sql: "ALTER TABLE telemetry_minute_buckets ADD COLUMN fault_count INTEGER NOT NULL DEFAULT 0")
  try db.execute(sql: "INSERT INTO alerts VALUES ('legacy-global','speed',20,NULL,1,'beep',100,NULL)")
  try db.execute(sql: "INSERT INTO boards (id,name,ble_id,created_at) VALUES ('historical-board','Historical','historical-ble',100)")
  try db.execute(sql: "INSERT INTO telemetry_frames (captured_at_ms,elapsed_realtime_ms,device_id,device_name,flags,changed_mask_1,changed_mask_2,speed_centi_kmh) VALUES (1000,10,'historical-ble','Historical',1,1,0,2468)")
}
try VescapeDatabase.migrator.migrate(authenticV1)
try authenticV1.read { db in
  let alertCount = try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM alerts WHERE id = 'legacy-global'")
  let frameBoard = try String.fetchOne(db, sql: "SELECT board_id FROM telemetry_frames WHERE captured_at_ms=1000")
  let frameColumns = try db.columns(in: "telemetry_frames").map(\.name)
  let ledger = try VescapeDatabase.migrator.appliedIdentifiers(db)
  try require(alertCount == 0, "authentic v1 retained unowned global Alert Rule")
  try require(frameBoard == "historical-board", "authentic v1 lost telemetry ownership")
  try require(!frameColumns.contains("fault_code"), "authentic v1 retained fault column")
  try require(ledger == Set(migrationIdentifiers), "authentic v1 final ledger")
}
try authenticV1.close()

// @parity /modules/vescape-core/persistence-jvm/src/test/kotlin/expo/modules/vescapecore/database/DatabaseMigrationMatrixHostTest.kt
let presetRowsQueue = try DatabaseQueue()
try VescapeDatabase.migrator.migrate(presetRowsQueue, upTo: "v50_alert_sound_count")
try presetRowsQueue.write { db in
  for id in ["chosen", "untouched"] {
    try db.execute(sql: "INSERT INTO boards (id,name,ble_id,created_at) VALUES (?,?,NULL,100)", arguments: [id, id])
  }
  try db.execute(sql: "INSERT INTO boards (id,name,ble_id,created_at,deleted_at) VALUES ('gone','gone',NULL,100,200)")
  try db.execute(sql: "INSERT INTO board_settings VALUES ('chosen','alertPreset','{\"speed\":\"safe\",\"duty\":\"custom\",\"motor-temp\":\"normal\"}',5000)")
  try db.execute(sql: "INSERT INTO board_settings VALUES ('chosen','alertPresetSound','{\"speed\":{\"geiger\":\"geiger:mid\"}}',5000)")
  try db.execute(sql: "INSERT INTO board_settings VALUES ('chosen','matchBoardConfig','{\"motor-temp\":true,\"speed\":true}',5000)")
  try db.execute(sql: "INSERT INTO board_settings VALUES ('untouched','alertPreset','not json',5000)")
  try db.execute(sql: "INSERT INTO alerts (board_id,id,control_id,threshold,threshold_max,enabled,sound_type,created_at,source) VALUES ('chosen','preset:speed:0','speed',36,45,1,'geiger:hard',5001,'preset')")
  try db.execute(sql: "INSERT INTO alerts (board_id,id,control_id,threshold,threshold_max,enabled,sound_type,created_at,source) VALUES ('chosen','preset:duty:0','duty',80,90,1,'geiger:soft',5002,'preset')")
  try db.execute(sql: "INSERT INTO alerts (board_id,id,control_id,threshold,threshold_max,enabled,sound_type,created_at,source) VALUES ('chosen','rider-duty','duty',70,NULL,0,'tts:Duty',5003,NULL)")
}
try VescapeDatabase.migrator.migrate(presetRowsQueue)
try presetRowsQueue.read { db in
  let expected = ["speed": "preset(safe):geiger=mid", "duty": "preset(off):geiger=soft", "motor-temp": "preset(normal):match=on", "controller-temp": "preset(off)", "battery": "preset(off)"]
  for (metric, spec) in expected {
    try require(try String.fetchOne(db, sql: "SELECT spec FROM alerts WHERE board_id='chosen' AND id=?", arguments: ["preset:\(metric)"]) == spec, "v51 \(metric) preset row")
    try require(try String.fetchOne(db, sql: "SELECT spec FROM alerts WHERE board_id='untouched' AND id=?", arguments: ["preset:\(metric)"]) == "preset(off)", "v51 unselected Board stays Off")
  }
  try require(try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM alerts WHERE board_id='gone'") == 0, "v51 skips tombstones")
  try require(try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM alerts WHERE id LIKE 'preset:%:%'") == 0, "v51 drops copied preset rows")
  try require(try String.fetchOne(db, sql: "SELECT spec FROM alerts WHERE id='rider-duty'") == "tts:Duty", "v51 keeps rider rules")
  try require(try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM board_settings WHERE key IN ('alertPreset','matchBoardConfig','alertPresetSound')") == 0, "v51 drops preset settings")
  try require(try !db.columns(in: "alerts").contains { ["source", "sound_type"].contains($0.name) }, "v51 drops source and renames sound_type")
}
try presetRowsQueue.close()

let swapDirectory = FileManager.default.temporaryDirectory
  .appendingPathComponent("vescape-host-swap-\(UUID().uuidString)", isDirectory: true)
try FileManager.default.createDirectory(at: swapDirectory, withIntermediateDirectories: true)
defer { try? FileManager.default.removeItem(at: swapDirectory) }
let swapTarget = swapDirectory.appendingPathComponent("vescape.db")
let swapWal = URL(fileURLWithPath: swapTarget.path + "-wal")
let swapShm = URL(fileURLWithPath: swapTarget.path + "-shm")
let swapCandidate = swapDirectory.appendingPathComponent("candidate.db")
try Data("original".utf8).write(to: swapTarget)
try Data("original-wal".utf8).write(to: swapWal)
try Data("original-shm".utf8).write(to: swapShm)
try Data("candidate".utf8).write(to: swapCandidate)
do {
  _ = try replacingDatabaseFiles(source: swapCandidate, target: swapTarget) { _ in
    throw Failure(description: "forced installed-candidate validation failure")
  }
  throw Failure(description: "failed database swap reported success")
} catch let error as Failure where error.description == "forced installed-candidate validation failure" {}
let swappedTargetData = try Data(contentsOf: swapTarget)
let swappedWalData = try Data(contentsOf: swapWal)
let swappedShmData = try Data(contentsOf: swapShm)
try require(swappedTargetData == Data("original".utf8), "database swap lost original database")
try require(swappedWalData == Data("original-wal".utf8), "database swap lost original WAL")
try require(swappedShmData == Data("original-shm".utf8), "database swap lost original SHM")

let invalidArchiveDatabase = try DatabaseQueue()
try VescapeDatabase.migrator.migrate(invalidArchiveDatabase)
let invalidArchiveURL = swapDirectory.appendingPathComponent("archive.sqlite")
try invalidArchiveDatabase.backup(to: DatabaseQueue(path: invalidArchiveURL.path))
try invalidArchiveDatabase.close()
let invalidDatabaseData = try Data(contentsOf: invalidArchiveURL)
for (version, format) in [(44, "vesc-db-backup"), (43, "unknown-format")] {
  let manifest = try JSONSerialization.data(withJSONObject: [
    "format": format, "platform": "android", "schemaVersion": version,
  ])
  let archive = DatabaseBackupArchive.archive(database: invalidDatabaseData, manifest: manifest)
  let invalidStage = swapDirectory.appendingPathComponent("invalid-\(version)-\(format)", isDirectory: true)
  try FileManager.default.createDirectory(at: invalidStage, withIntermediateDirectories: true)
  var rejected = false
  do { _ = try DatabaseBackupManager.stageBackupArchive(archive, in: invalidStage) } catch { rejected = true }
  try require(rejected, "invalid or unsupported archive was accepted")
}

do {
  let v64 = try DatabaseQueue()
  try VescapeDatabase.migrator.migrate(v64, upTo: "v64_external_ingest_batches")
  try v64.write { db in
    try require(try !db.tableExists("board_warning_clearances"), "v64 has no warning clearances")
    try db.execute(sql: "INSERT INTO board_warnings (board_id,kind,severity,first_detected_at,last_detected_at,payload_json) VALUES ('b','cell-spread','warn',1,2,'{}')")
  }
  try VescapeDatabase.migrator.migrate(v64)
  try v64.read { db in
    try require(try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM board_warning_clearances") == 0, "v65 adds an empty clearance table")
    try require(try Int64.fetchOne(db, sql: "SELECT last_detected_at FROM board_warnings WHERE board_id = 'b'") == 2, "v65 keeps warnings")
    try requireSharedSchema("migrated-v64-warning-clearances", db, root: root)
  }
}

if let exchangePath = ProcessInfo.processInfo.environment["VESCAPE_BACKUP_EXCHANGE"] {
  let exchange = URL(fileURLWithPath: exchangePath, isDirectory: true)
  let stage = exchange.appendingPathComponent("swift-stage", isDirectory: true)
  try FileManager.default.createDirectory(at: stage, withIntermediateDirectories: true)
  let androidArchive = try Data(contentsOf: exchange.appendingPathComponent("android.zip"))
  let staged = try DatabaseBackupManager.stageBackupArchive(androidArchive, in: stage)
  let importedAndroid = try VescapeDatabase.openRestoredDatabase(
    at: staged.database,
    schemaVersion: staged.roomVersion
  )
  try importedAndroid.read { db in
    let board = try String.fetchOne(db, sql: "SELECT name FROM boards WHERE id='cross-board'")
    let setting = try String.fetchOne(db, sql: "SELECT value_json FROM board_settings WHERE board_id='cross-board' AND key='description'")
    let tune = try String.fetchOne(db, sql: "SELECT name FROM tune_profiles WHERE id='cross-tune'")
    let favorite = try String.fetchOne(db, sql: "SELECT name FROM favorites WHERE id='cross-favorite'")
    let config = try String.fetchOne(db, sql: "SELECT values_json FROM board_config_values WHERE board_id='cross-board'")
    let configSchemaHash = try String.fetchOne(db, sql: "SELECT schema_hash FROM board_config_values WHERE board_id='cross-board'")
    let configSchemaXml = try String.fetchOne(db, sql: "SELECT raw_xml FROM board_config_schemas WHERE schema_hash='cross-schema-hash'")
    let configRevision = try Row.fetchOne(db, sql: "SELECT refloat_version, schema_hash, package_signature, raw_config, source, tune_profile_id FROM board_config_revisions WHERE board_id='cross-board'")
    let speed = try Int.fetchOne(db, sql: "SELECT speed_centi_kmh FROM telemetry_frames WHERE captured_at_ms=1000")
    try require(board == "Cross Board", "Android archive lost Board on iOS")
    try require(setting == "\"durable\"", "Android archive lost Board setting on iOS")
    try require(tune == "Cross Tune", "Android archive lost Tune Profile on iOS")
    try require(favorite == "Cross Favorite", "Android archive lost Favorite on iOS")
    let clearedAtMs = try BoardWarningStore.clearance(db, boardId: "cross-board", kind: "cell-spread")
    try require(clearedAtMs == 109, "Android archive lost the warning clearance on iOS")
    try require(config == "{\"motor_current_max\":55.5}", "Android archive lost config on iOS")
    try require(configSchemaHash == "cross-schema-hash", "Android archive lost board_config_values.schema_hash on iOS")
    try require(configSchemaXml == "<ConfigParams><Params><kp><type>1</type><vTx>8</vTx><vTxDoubleScale>1000</vTxDoubleScale></kp></Params><SerOrder><ser>kp</ser></SerOrder></ConfigParams>", "Android archive lost board_config_schemas on iOS")
    try require(configRevision?["refloat_version"] as String? == "2.0.0", "Android archive lost board_config_revisions on iOS")
    try require(configRevision?["schema_hash"] as String? == "cross-schema-hash", "Android archive lost revision schema_hash on iOS")
    try require(configRevision?["package_signature"] as Int64? == 42, "Android archive lost revision signature on iOS")
    try require(configRevision?["raw_config"] as Data? == Data([1, 2, 3]), "Android archive lost revision raw_config on iOS")
    try require(configRevision?["source"] as String? == "app", "Android archive lost revision source on iOS")
    try require(configRevision?["tune_profile_id"] as String? == "cross-tune", "Android archive lost revision tune_profile_id on iOS")
    try require(speed == 2468, "Android archive lost Ride Recording on iOS")
    try requireCrossChunkSpeeds(db, "Android archive")
    try requireCrossTrack(db, "Android archive")
    let track = try fetchRideTrack(db, fromMs: 0, toMs: 2000, boardId: "cross-board")
    try require(track.count == 1, "Android archive lost independent GPS fix")
    try require(track.first?["accuracy_cm"] as Int? == 3500, "Android archive discarded poor GPS accuracy")
    let previewFixes = try bucketPreviewFixes()
    for (minute, points) in Dictionary(grouping: previewFixes, by: { $0.fixAtMs / 60000 * 60000 }) {
      let preview = try String.fetchOne(db, sql: "SELECT route_preview FROM telemetry_minute_buckets WHERE bucket_start_ms = ? AND board_id = ?",
        arguments: [minute, points[0].boardId])!
      let expected = try BucketRoutePreview.decode(BucketRoutePreview.build(points))
      try require(try BucketRoutePreview.decode(preview) == expected, "Android preview geometry survives iOS restore")
    }
  }
  try importedAndroid.close()

  let androidV14Archive = try Data(contentsOf: exchange.appendingPathComponent("android-v14.zip"))
  let v14Stage = exchange.appendingPathComponent("swift-v14-stage", isDirectory: true)
  try FileManager.default.createDirectory(at: v14Stage, withIntermediateDirectories: true)
  let stagedV14 = try DatabaseBackupManager.stageBackupArchive(androidV14Archive, in: v14Stage)
  try require(stagedV14.roomVersion == 14, "first Android archive generation resolved incorrectly")
  let importedV14 = try VescapeDatabase.openRestoredDatabase(
    at: stagedV14.database,
    schemaVersion: stagedV14.roomVersion
  )
  try importedV14.read { db in
    let board = try String.fetchOne(db, sql: "SELECT name FROM boards WHERE id='board-era3'")
    let description = try String.fetchOne(db, sql: "SELECT value_json FROM board_settings WHERE board_id='board-era3' AND key='description'")
    let eraSetting = try String.fetchOne(db, sql: "SELECT value_json FROM app_settings WHERE key='era-setting'")
    let tune = try String.fetchOne(db, sql: "SELECT name FROM tune_profiles WHERE id='v14-tune'")
    let speed = try Int.fetchOne(db, sql: "SELECT speed_centi_kmh FROM telemetry_frames WHERE captured_at_ms=1000")
    let minVoltage = try Int.fetchOne(db, sql: "SELECT min_battery_voltage_mv FROM telemetry_minute_buckets WHERE bucket_start_ms=960")
    let gpsDistance = try Int.fetchOne(db, sql: "SELECT gps_distance_cm FROM telemetry_minute_buckets WHERE bucket_start_ms=960")
    let placesExist = try db.tableExists("places")
    let ledger = try VescapeDatabase.migrator.appliedIdentifiers(db)
    try require(board == "Era Three", "v14 archive lost Board")
    try require(description == "\"kept\"", "v14 archive lost migrated Board setting")
    try require(eraSetting == "\"preserved\"", "v14 archive lost app setting")
    try require(tune == "V14 Tune", "v14 archive lost pre-presentation Tune Profile")
    try require(speed == 1234, "v14 archive lost Ride Recording")
    try require(minVoltage == 50000, "v14 archive lost bucket battery value")
    try require(gpsDistance == 20, "v14 archive lost bucket GPS value")
    try require(placesExist, "v14 archive skipped places migration")
    try require(ledger == Set(migrationIdentifiers), "v14 archive did not reach final GRDB ledger")
  }
  try importedV14.close()

  for version in [18, 19, 20] {
    let archive = try Data(contentsOf: exchange.appendingPathComponent("android-v\(version).zip"))
    let stage = exchange.appendingPathComponent("swift-v\(version)-stage", isDirectory: true)
    try FileManager.default.createDirectory(at: stage, withIntermediateDirectories: true)
    let staged = try DatabaseBackupManager.stageBackupArchive(archive, in: stage)
    let imported = try VescapeDatabase.openRestoredDatabase(
      at: staged.database,
      schemaVersion: staged.roomVersion
    )
    try imported.read { db in
      let place = try Row.fetchOne(db, sql: "SELECT * FROM places WHERE id='era-zone'")
      let battery = try String.fetchOne(db, sql: "SELECT value_json FROM board_settings WHERE board_id='board-era3' AND key='batteryConfig'")
      let ledger = try VescapeDatabase.migrator.appliedIdentifiers(db)
      try requireSharedSchema("restored-android-v\(version)", db, root: root)
      try require(place?["name"] as String? == "Era Zone", "v\(version) archive lost Place name")
      try require(place?["icon"] as String? == "home", "v\(version) archive lost Place icon")
      try require(place?["privacy_zone_enabled"] as Int? == 1, "v\(version) archive lost Place privacy state")
      try require(place?["center_latitude_e7"] as Int64? == 510_000_000, "v\(version) archive lost Place latitude")
      try require(place?["center_longitude_e7"] as Int64? == 170_000_000, "v\(version) archive lost Place longitude")
      try require(place?["privacy_radius_meters"] as Int64? == 250, "v\(version) archive lost Place radius")
      if version >= 19 {
        try require(battery == "{\"cells\":20}", "v\(version) archive lost migrated battery config")
      }
      try require(ledger == Set(migrationIdentifiers), "v\(version) archive did not reach final GRDB ledger")
    }
    try imported.close()
  }

  do {
    let archive = try Data(contentsOf: exchange.appendingPathComponent("android-v59.zip"))
    let stage = exchange.appendingPathComponent("swift-v59-stage", isDirectory: true)
    try FileManager.default.createDirectory(at: stage, withIntermediateDirectories: true)
    let staged = try DatabaseBackupManager.stageBackupArchive(archive, in: stage)
    try require(staged.roomVersion == 59, "v59 archive generation resolved incorrectly")
    let imported = try VescapeDatabase.openRestoredDatabase(
      at: staged.database,
      schemaVersion: staged.roomVersion
    )
    try imported.read { db in
      try requireSharedSchema("restored-android-v59", db, root: root)
      try require(try !db.tableExists("privacy_zones"), "v59 restore left privacy_zones table behind")
      let count = try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM places")
      try require(count == 4, "v59 restore dropped a place (got \(count ?? -1))")
      let oldHome = try Row.fetchOne(db, sql: "SELECT * FROM places WHERE id='home-old'")
      try require(oldHome?["preset"] as String? == "custom", "v59 duplicate home demoted to custom")
      try require(oldHome?["privacy_zone_enabled"] as Int? == 1, "v59 demoted home keeps privacy zone")
      try require(oldHome?["privacy_radius_meters"] as Int64? == 200, "v59 demoted home keeps radius")
      let home = try Row.fetchOne(db, sql: "SELECT * FROM places WHERE id='home-new'")
      let work = try Row.fetchOne(db, sql: "SELECT * FROM places WHERE id='work-1'")
      let custom = try Row.fetchOne(db, sql: "SELECT * FROM places WHERE id='custom-1'")
      try require(home?["preset"] as String? == "home", "v59 newest home keeps preset")
      try require(home?["icon"] as String? == "home", "v59 home icon")
      try require(home?["privacy_radius_meters"] as Int64? == 5000, "v59 home >3km radius preserved")
      try require(work?["icon"] as String? == "work", "v59 work icon")
      try require(work?["privacy_zone_enabled"] as Int? == 0, "v59 work disabled preserved")
      try require(custom?["icon"] as String? == "pin", "v59 custom icon")
      try require(custom?["privacy_radius_meters"] as Int64? == 4500, "v59 custom >3km radius preserved")
    }
    try imported.close()
  }

  do {
    let v59 = try DatabaseQueue()
    try VescapeDatabase.migrator.migrate(v59, upTo: "v59_sync")
    try v59.write { db in
      try db.execute(sql: "INSERT INTO sync_actions (target, entity_id, deleted_at) VALUES ('privacyZone', 'gone-1', 3000)")
      try db.execute(sql: "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('syncRidesEnabled', 'true', 1234)")
    }
    try VescapeDatabase.migrator.migrate(v59)
    try v59.read { db in
      let target = try String.fetchOne(db, sql: "SELECT target FROM sync_actions WHERE entity_id='gone-1'")
      try require(target == "place", "v60 migrates pending privacyZone sync actions to place")
      let placesSync = try String.fetchOne(db, sql: "SELECT value_json FROM app_settings WHERE key='syncPlacesEnabled'")
      try require(placesSync == "true", "v60 seeds syncPlacesEnabled from syncRidesEnabled")
    }
  }

  do {
    let v60 = try DatabaseQueue()
    try VescapeDatabase.migrator.migrate(v60, upTo: "v60_places")
    try v60.write { db in
      try db.execute(sql: "INSERT INTO boards (id,name,created_at) VALUES ('board-v60','V60',100)")
      try db.execute(sql: "INSERT INTO ride_track_points (board_key,fix_at_ms,latitude_e7,longitude_e7,pulled) VALUES (1,6000,10,20,0),(1,7000,11,21,1),(NULL,8000,12,22,0)")
      try db.execute(sql: "INSERT INTO sync_cursors (table_name,uploaded_seq) VALUES ('ride_track_points',1)")
    }
    try VescapeDatabase.migrator.migrate(v60)
    try v60.write { db in
      let points = try String.fetchOne(db, sql: "SELECT group_concat(fix_at_ms||':'||pulled, ',') FROM (SELECT * FROM ride_track_points ORDER BY id)")
      try require(points == "6000:0,7000:1,8000:0", "v61 keeps ride track points and their pulled flag")
      try require(try Int.fetchOne(db, sql: "SELECT uploaded_seq FROM sync_cursors WHERE table_name='ride_track_points'") == 1, "v61 keeps the upload cursor")
      try require(try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM ride_track_chunks") == 0, "v61 adds an empty track chunk table")
      try db.execute(sql: "INSERT INTO ride_track_chunks (board_key,minute_start_ms,codec_version,sample_count,first_at_ms,last_at_ms,payload) VALUES (1,0,1,1,6000,6000,X'01')")
      try require(try Bool.fetchOne(db, sql: "SELECT sync_seq > 0 AND updated_at > 0 FROM ride_track_chunks") == true, "v61 stamps track chunks")
    }
  }

  let iosDatabaseURL = exchange.appendingPathComponent("ios.sqlite")
  let iosDatabase = try DatabaseQueue(path: iosDatabaseURL.path)
  try VescapeDatabase.migrator.migrate(iosDatabase)
  try iosDatabase.write { db in
    try db.execute(sql: "INSERT INTO boards (id,name,ble_id,created_at) VALUES ('cross-board','Cross Board','cross-ble',100)")
    try db.execute(sql: "INSERT INTO board_settings (board_id,key,value_json,updated_at) VALUES ('cross-board','transport','\"direct\"',100)")
    try db.execute(sql: "INSERT INTO board_settings (board_id,key,value_json,updated_at) VALUES ('cross-board','description','\"durable\"',101)")
    try db.execute(sql: "INSERT INTO app_settings (key,value_json,updated_at) VALUES ('cross-setting','\"ios\"',102)")
    try db.execute(sql: "INSERT INTO tune_profiles (id,board_id,name,icon,color,fields_json,created_at,updated_at,refloat_base_version) VALUES ('cross-tune','cross-board','Cross Tune','gauge','orange','{\"kp\":2}',103,104,'2.0')")
    try db.execute(sql: "INSERT INTO favorites (id,board_id,name,start_ms,end_ms,created_at,updated_at,sample_count,gps_point_count,distance_cm,moving_duration_ms,avg_speed_centi_kmh,max_speed_centi_kmh,battery_used_wh_milli) VALUES ('cross-favorite','cross-board','Cross Favorite',900,1100,105,106,1,0,200,100,2400,2468,2)")
    try db.execute(sql: "INSERT INTO board_config_schemas (schema_hash,raw_xml,created_at) VALUES ('cross-schema-hash','<ConfigParams><Params><kp><type>1</type><vTx>8</vTx><vTxDoubleScale>1000</vTxDoubleScale></kp></Params><SerOrder><ser>kp</ser></SerOrder></ConfigParams>',106)")
    try db.execute(sql: "INSERT INTO board_config_values (board_id,refloat_base_version,values_json,captured_at,schema_hash) VALUES ('cross-board','2.0','{\"motor_current_max\":55.5}',107,'cross-schema-hash')")
    try db.execute(sql: "INSERT INTO board_config_revisions (uuid,board_id,refloat_version,schema_hash,package_signature,raw_config,source,changes_json,tune_profile_id,created_at) VALUES ('cross-revision','cross-board','2.0.0','cross-schema-hash',42,?,'app','[]','cross-tune',108)", arguments: [Data([1, 2, 3])])
    try db.execute(sql: "INSERT INTO telemetry_frames (captured_at_ms,elapsed_realtime_ms,board_id,flags,changed_mask_1,changed_mask_2,speed_centi_kmh) VALUES (1000,10,'cross-board',1,1,0,2468)")
    try BoardWarningStore.stampClearance(db, boardId: "cross-board", kind: "cell-spread", clearedAtMs: 110)
    try db.execute(sql: "INSERT INTO vesc_fault_occurrences (id,board_id,code,occurred_at,last_observed_at,cleared_at,dismissed) VALUES ('cross-fault','cross-board',7,1000,1001,NULL,0)")
    try db.execute(sql: "INSERT INTO vesc_fault_captures (occurrence_id,board_id,started_at,opened_at,sample_count) VALUES ('cross-fault','cross-board',900,1000,1)")
    try db.execute(sql: "INSERT INTO vesc_fault_capture_samples (occurrence_id,captured_at,speed,state) VALUES ('cross-fault',1000,24.68,1)")
    try insertRideTrackPoint(db, RideTrackPoint(boardId: "cross-board", fixAtMs: 1200, latitudeE7: 510000000, longitudeE7: 170000000, accuracyCm: 3500, gpsSpeedCentiMps: 400, bearingCentiDeg: 9000, altitudeCm: 12300))
    let previewFixes = try bucketPreviewFixes()
    try RecordingPersistenceSQL.insertTrackAndBuckets(db, track: previewFixes, buckets: buildTelemetryBuckets([], locationPoints: rideTrackBucketPoints(previewFixes)))
    for frame in crossChunkFrames() {
      try db.execute(sql: RecordingPersistenceSQL.insertFrame, arguments: RecordingPersistenceSQL.frameArguments(frame))
    }
    try require(try sealTelemetryMinute(db, TelemetryMinuteKey(boardId: "cross-board", minuteStartMs: 60_000)) == 2, "iOS seals the cross-platform minute")
    for point in crossTrackPoints() { try insertRideTrackPoint(db, point) }
    try require(try packRideTrackMinute(db, TelemetryMinuteKey(boardId: "cross-board", minuteStartMs: 60_000)) == 2, "iOS packs the cross-platform track minute")
    try db.execute(sql: "PRAGMA user_version = \(VESCAPE_DATABASE_VERSION)")
  }
  try iosDatabase.close()
  let iosData = try Data(contentsOf: iosDatabaseURL)
  let iosManifest = try DatabaseBackupArchive.manifest(
    platform: "ios", schemaVersion: VESCAPE_DATABASE_VERSION, appVersion: "host",
    dbSizeBytes: Int64(iosData.count), createdAt: 1
  )
  try DatabaseBackupArchive.archive(database: iosData, manifest: iosManifest)
    .write(to: exchange.appendingPathComponent("ios.zip"), options: .atomic)

  let iosV53URL = exchange.appendingPathComponent("ios-v53.sqlite")
  let iosV53 = try DatabaseQueue(path: iosV53URL.path)
  try VescapeDatabase.migrator.migrate(iosV53, upTo: "v53_weather_observations")
  try iosV53.write { db in
    try db.execute(sql: "INSERT INTO boards (id,name,ble_id,transport,created_at) VALUES ('v53-board','V53 Board','v53-ble','98',100)")
    try db.execute(sql: "INSERT INTO boards (id,name,ble_id,transport,created_at,deleted_at) VALUES ('v53-gone','Gone','gone-ble','direct',101,200)")
    try db.execute(sql: "DROP TABLE vesc_fault_capture_samples")
    try db.execute(sql: "CREATE TABLE vesc_fault_capture_samples (id INTEGER PRIMARY KEY AUTOINCREMENT, occurrence_id TEXT NOT NULL, captured_at INTEGER NOT NULL, speed REAL, duty_cycle REAL, erpm REAL, battery_voltage REAL, battery_current REAL, motor_current REAL, temp_mosfet REAL, temp_motor REAL, pitch REAL, roll REAL, balance_pitch REAL, adc1 REAL, adc2 REAL, state INTEGER)")
    try db.execute(sql: "CREATE INDEX index_vesc_fault_capture_samples_occurrence_id_captured_at ON vesc_fault_capture_samples(occurrence_id, captured_at)")
    try db.execute(sql: "INSERT INTO vesc_fault_capture_samples (occurrence_id,captured_at,speed,state) VALUES ('v53-fault',1000,12.5,1)")
    try db.execute(sql: "CREATE TABLE stray_parent (id INTEGER PRIMARY KEY)")
    try db.execute(sql: "CREATE TABLE stray_child (id INTEGER PRIMARY KEY, parent_id INTEGER NOT NULL REFERENCES stray_parent(id))")
    try db.execute(sql: "INSERT INTO stray_parent (id) VALUES (1)")
    try db.execute(sql: "INSERT INTO stray_child (id, parent_id) VALUES (1, 1)")
    try db.execute(sql: "PRAGMA user_version = 53")
  }
  try iosV53.close()
  let iosV53Data = try Data(contentsOf: iosV53URL)
  let iosV53Manifest = try DatabaseBackupArchive.manifest(
    platform: "ios", schemaVersion: 53, appVersion: "host-v53",
    dbSizeBytes: Int64(iosV53Data.count), createdAt: 1
  )
  try DatabaseBackupArchive.archive(database: iosV53Data, manifest: iosV53Manifest)
    .write(to: exchange.appendingPathComponent("ios-v53.zip"), options: .atomic)
  let upgradedV53 = try VescapeDatabase.openRestoredDatabase(at: iosV53URL, schemaVersion: 53)
  try upgradedV53.read { db in
    try requireSharedSchema("upgraded-ios-v53", db, root: root)
    let transports = try Row.fetchAll(db, sql: "SELECT board_id, value_json FROM board_settings WHERE key = 'transport'")
    try require(transports.map { $0["board_id"] as String } == ["v53-board"], "v54 moved transport for the wrong Boards")
    try require(transports.first?["value_json"] as String? == "\"98\"", "v54 changed the transport value")
    try require(try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM vesc_fault_capture_samples") == 1, "v54 lost a capture sample")
  }
  try upgradedV53.close()
}
// @parity /modules/vescape-core/persistence-jvm/src/test/kotlin/expo/modules/vescapecore/telemetry/AccessoryPersistenceHostTest.kt
let accessoryFixture = try JSONSerialization.jsonObject(
  with: Data(contentsOf: root.appendingPathComponent("shared/accessory-persistence-contract.json"))
) as! [String: Any]
try require(
  accessoryFixture["scenario"] as? String == "accessory-enrollment-close-reopen",
  "unknown accessory scenario")
let accessorySpec = accessoryFixture["accessory"] as! [String: Any]
let otherAccessorySpec = accessoryFixture["other"] as! [String: Any]
let accessoryURL = FileManager.default.temporaryDirectory
  .appendingPathComponent("vescape-accessories-\(UUID().uuidString).db")
var accessoryQueue: DatabaseQueue? = try DatabaseQueue(path: accessoryURL.path)
try VescapeDatabase.migrator.migrate(accessoryQueue!)
var accessoryStore = AccessoryStore(dbWriter: accessoryQueue!)

func savedAccessory(_ spec: [String: Any], overrides: [String: Any] = [:]) -> SavedAccessory {
  func value(_ key: String) -> Any? { overrides[key] ?? spec[key] }
  return SavedAccessory(
    accessoryId: value("accessoryId") as! String,
    name: value("name") as! String,
    firmwareVersion: value("firmwareVersion") as! String,
    protocolVersion: (value("protocolVersion") as? NSNumber)?.intValue,
    deviceId: value("deviceId") as? String,
    capabilitiesJson: value("capabilitiesJson") as! String,
    enrolledAt: Int64(int(value("enrolledAt"))),
    lastConnectedAt: (value("lastConnectedAt") as? NSNumber)?.int64Value)
}

try accessoryStore.upsert(savedAccessory(accessorySpec))
try accessoryStore.upsert(savedAccessory(otherAccessorySpec))
try accessoryQueue!.close()

accessoryQueue = try DatabaseQueue(path: accessoryURL.path)
accessoryStore = AccessoryStore(dbWriter: accessoryQueue!)
let reopenedAccessories = try accessoryStore.accessories()
try require(
  reopenedAccessories.map(\.accessoryId)
    == [accessorySpec["accessoryId"] as! String, otherAccessorySpec["accessoryId"] as! String],
  "Accessory reopen order")
try require(
  reopenedAccessories.first?.capabilitiesJson == accessorySpec["capabilitiesJson"] as? String,
  "Accessory capabilities reopen")
try require(reopenedAccessories.first?.lastConnectedAt == nil, "Accessory connected before it was")

let observedAccessory = savedAccessory(
  accessorySpec,
  overrides: [
    "name": accessorySpec["renamedTo"]!,
    "firmwareVersion": accessorySpec["updatedFirmwareVersion"]!,
    "deviceId": accessorySpec["movedDeviceId"]!,
    "capabilitiesJson": accessorySpec["changedCapabilitiesJson"]!,
    "enrolledAt": accessorySpec["reEnrolledAt"]!,
    "lastConnectedAt": accessorySpec["connectedAt"]!,
  ])
let revalidated = try accessoryStore.revalidate(observedAccessory)
try require(revalidated, "Accessory revalidate")
let afterRevalidation = try accessoryStore.accessories()
try require(afterRevalidation.count == 2, "rename duplicated an Accessory")

let revalidatedUnknown = try accessoryStore.revalidate(
  savedAccessory(accessorySpec, overrides: ["accessoryId": "not-enrolled"]))
try require(!revalidatedUnknown, "revalidate invented an Accessory")
let afterUnknownRevalidation = try accessoryStore.accessories()
try require(afterUnknownRevalidation.count == 2, "revalidate added a row")
try accessoryQueue!.close()

accessoryQueue = try DatabaseQueue(path: accessoryURL.path)
accessoryStore = AccessoryStore(dbWriter: accessoryQueue!)
let persistedAccessory = try accessoryStore.accessory(accessorySpec["accessoryId"] as! String)
try require(
  persistedAccessory?.name == accessorySpec["renamedTo"] as? String, "Accessory rename reopen")
try require(
  persistedAccessory?.firmwareVersion == accessorySpec["updatedFirmwareVersion"] as? String,
  "Accessory firmware reopen")
try require(
  persistedAccessory?.enrolledAt == Int64(int(accessorySpec["enrolledAt"])),
  "Accessory enrolledAt moved")
try require(
  persistedAccessory?.capabilitiesJson == accessorySpec["capabilitiesJson"] as? String,
  "Accessory capability baseline overwritten")
try require(
  persistedAccessory?.lastConnectedAt == Int64(int(accessorySpec["connectedAt"])),
  "Accessory last connected reopen")

let forgotten = try accessoryStore.forget(accessorySpec["accessoryId"] as! String)
try require(forgotten, "Accessory forget")
let forgottenAgain = try accessoryStore.forget(accessorySpec["accessoryId"] as! String)
try require(!forgottenAgain, "forgetting twice reported a second removal")
try accessoryQueue!.close()

accessoryQueue = try DatabaseQueue(path: accessoryURL.path)
accessoryStore = AccessoryStore(dbWriter: accessoryQueue!)
let remainingAccessories = try accessoryStore.accessories()
try require(
  remainingAccessories.map(\.accessoryId) == [otherAccessorySpec["accessoryId"] as! String],
  "forget removed the wrong Accessory")
try accessoryQueue!.close()
try? FileManager.default.removeItem(at: accessoryURL)

// @parity /modules/vescape-core/persistence-jvm/src/test/kotlin/expo/modules/vescapecore/telemetry/AccessoryPersistenceHostTest.kt `calibrationSurvivesRestartAndIsForgottenWithItsAccessory`
let clearanceSpec = accessoryFixture["groundClearance"] as! [String: Any]
let clearanceOwner = accessorySpec["accessoryId"] as! String
let clearanceOtherOwner = otherAccessorySpec["accessoryId"] as! String
let noseCapability = clearanceSpec["capabilityId"] as! String
let tailCapability = clearanceSpec["tailCapabilityId"] as! String
let noseCalibrationSpec = clearanceSpec["calibration"] as! [String: Any]
let noseRecalibratedSpec = clearanceSpec["recalibrated"] as! [String: Any]
let tailCalibrationSpec = clearanceSpec["tailCalibration"] as! [String: Any]

func savedCalibration(_ owner: String, _ capabilityId: String, _ spec: [String: Any])
  -> SavedGroundClearance
{
  SavedGroundClearance(
    accessoryId: owner, capabilityId: capabilityId,
    nearCm: (spec["nearCm"] as! NSNumber).doubleValue,
    farCm: (spec["farCm"] as! NSNumber).doubleValue,
    direction: spec["direction"] as! String,
    strengthPercent: (spec["strengthPercent"] as! NSNumber).intValue,
    updatedAt: Int64(int(spec["updatedAt"])))
}

let clearanceURL = FileManager.default.temporaryDirectory
  .appendingPathComponent("vescape-ground-clearance-\(UUID().uuidString).db")
var clearanceQueue: DatabaseQueue? = try DatabaseQueue(path: clearanceURL.path)
try VescapeDatabase.migrator.migrate(clearanceQueue!)
var clearanceStore = AccessoryStore(dbWriter: clearanceQueue!)
try clearanceStore.upsert(savedAccessory(accessorySpec))
try clearanceStore.upsert(savedAccessory(otherAccessorySpec))
try clearanceStore.saveGroundClearance(
  savedCalibration(clearanceOwner, noseCapability, noseCalibrationSpec))
try clearanceStore.saveGroundClearance(
  savedCalibration(clearanceOwner, tailCapability, tailCalibrationSpec))
try clearanceStore.saveGroundClearance(
  savedCalibration(
    clearanceOtherOwner, otherAccessorySpec["capabilityId"] as! String,
    otherAccessorySpec["calibration"] as! [String: Any]))
try clearanceQueue!.close()

clearanceQueue = try DatabaseQueue(path: clearanceURL.path)
clearanceStore = AccessoryStore(dbWriter: clearanceQueue!)
let reopenedCalibration = try clearanceStore.groundClearance(clearanceOwner, noseCapability)
try require(
  reopenedCalibration == savedCalibration(clearanceOwner, noseCapability, noseCalibrationSpec),
  "calibration did not survive close/reopen")
let reopenedCalibrationCount = try clearanceStore.groundClearances().count
try require(reopenedCalibrationCount == 3, "calibration reopen count")

try clearanceStore.saveGroundClearance(
  savedCalibration(clearanceOwner, noseCapability, noseRecalibratedSpec))
let afterRecalibration = try clearanceStore.groundClearances()
try require(afterRecalibration.count == 3, "recalibration added a row")
let recalibratedNose = try clearanceStore.groundClearance(clearanceOwner, noseCapability)
try require(
  recalibratedNose?.nearCm == (noseRecalibratedSpec["nearCm"] as! NSNumber).doubleValue,
  "recalibration did not take")
let untouchedTail = try clearanceStore.groundClearance(clearanceOwner, tailCapability)
try require(
  untouchedTail?.direction == tailCalibrationSpec["direction"] as? String,
  "recalibrating one capability disturbed another")

let clearanceRevalidated = try clearanceStore.revalidate(
  savedAccessory(accessorySpec, overrides: ["name": accessorySpec["renamedTo"]!]))
try require(clearanceRevalidated, "calibration-scenario revalidate")
let afterClearanceRevalidation = try clearanceStore.groundClearances()
try require(afterClearanceRevalidation.count == 3, "revalidate disturbed a calibration")
let baselineAfterRevalidation = try clearanceStore.accessory(clearanceOwner)
try require(
  baselineAfterRevalidation?.capabilitiesJson == accessorySpec["capabilitiesJson"] as? String,
  "revalidate moved the capability baseline")

let adopted = try clearanceStore.adoptCapabilities(
  clearanceOwner, capabilitiesJson: accessorySpec["changedCapabilitiesJson"] as! String)
try require(adopted, "adoptCapabilities on an enrolled Accessory")
let baselineAfterAdoption = try clearanceStore.accessory(clearanceOwner)
try require(
  baselineAfterAdoption?.capabilitiesJson == accessorySpec["changedCapabilitiesJson"] as? String,
  "adoptCapabilities did not rewrite the baseline")
let adoptedUnknown = try clearanceStore.adoptCapabilities(
  "not-enrolled", capabilitiesJson: accessorySpec["capabilitiesJson"] as! String)
try require(!adoptedUnknown, "adoptCapabilities invented an Accessory")
try clearanceQueue!.close()

clearanceQueue = try DatabaseQueue(path: clearanceURL.path)
clearanceStore = AccessoryStore(dbWriter: clearanceQueue!)
let clearedTail = try clearanceStore.clearGroundClearance(clearanceOwner, tailCapability)
try require(clearedTail, "clear calibration")
let clearedTailAgain = try clearanceStore.clearGroundClearance(clearanceOwner, tailCapability)
try require(!clearedTailAgain, "clearing twice reported a second removal")
let afterClear = try clearanceStore.groundClearances()
try require(afterClear.count == 2, "clear removed the wrong row")

let lightSpec = accessoryFixture["brakeLight"] as! [String: Any]
let lightSettings = SavedBrakeLight(accessoryId: clearanceOwner, capabilityId: lightSpec["capabilityId"] as! String, sensitivity: lightSpec["sensitivity"] as! Int, parked: lightSpec["parked"] as! String)
try clearanceStore.saveBrakeLight(lightSettings)
let otherLightSettings = SavedBrakeLight(accessoryId: clearanceOtherOwner, capabilityId: lightSettings.capabilityId, sensitivity: lightSettings.sensitivity, parked: lightSettings.parked)
try clearanceStore.saveBrakeLight(otherLightSettings)
let switchSpec = accessoryFixture["capabilitySettings"] as! [String: Any]
let switchSettings = SavedAccessoryCapabilitySettings(accessoryId: clearanceOwner, capabilityId: noseCapability, enabled: switchSpec["enabled"] as! Bool, samplingRateHz: (switchSpec["samplingRateHz"] as! NSNumber).doubleValue)
let otherSwitchSettings = SavedAccessoryCapabilitySettings(accessoryId: clearanceOtherOwner, capabilityId: noseCapability, enabled: switchSettings.enabled, samplingRateHz: (switchSpec["otherSamplingRateHz"] as! NSNumber).doubleValue)
try clearanceStore.saveCapabilitySettings(switchSettings)
try clearanceStore.saveCapabilitySettings(otherSwitchSettings)
try clearanceQueue!.close()
clearanceQueue = try DatabaseQueue(path: clearanceURL.path)
clearanceStore = AccessoryStore(dbWriter: clearanceQueue!)
let reopenedLights = try clearanceStore.brakeLights()
try require(reopenedLights == [lightSettings, otherLightSettings].sorted { $0.accessoryId < $1.accessoryId }, "light settings survive reopen independently")
let reopenedSwitches = try clearanceStore.capabilitySettings()
try require(reopenedSwitches == [switchSettings, otherSwitchSettings].sorted { $0.accessoryId < $1.accessoryId }, "capability switches survive reopen independently")
let calibrationBeforeToggle = try clearanceStore.groundClearance(clearanceOwner, noseCapability)
try clearanceStore.saveCapabilitySettings(.init(accessoryId: clearanceOwner, capabilityId: noseCapability, enabled: true, samplingRateHz: switchSettings.samplingRateHz))
let switchesAfterToggle = try clearanceStore.capabilitySettings()
try require(switchesAfterToggle.first { $0.accessoryId == clearanceOwner }?.samplingRateHz == switchSettings.samplingRateHz, "toggle preserves sampling rate")
let calibrationAfterToggle = try clearanceStore.groundClearance(clearanceOwner, noseCapability)
try require(calibrationBeforeToggle == calibrationAfterToggle, "toggling must preserve calibration")
try clearanceStore.saveCapabilitySettings(switchSettings)

let clearanceForgotten = try clearanceStore.forget(clearanceOwner)
try require(clearanceForgotten, "calibration-scenario forget")
try clearanceQueue!.close()

clearanceQueue = try DatabaseQueue(path: clearanceURL.path)
clearanceStore = AccessoryStore(dbWriter: clearanceQueue!)
let orphanCalibration = try clearanceStore.groundClearance(clearanceOwner, noseCapability)
try require(orphanCalibration == nil, "forget left a calibration behind")
let survivingLights = try clearanceStore.brakeLights()
try require(survivingLights == [otherLightSettings], "forget removes only owned light settings")
let survivingSwitches = try clearanceStore.capabilitySettings()
try require(survivingSwitches == [otherSwitchSettings], "forget removes only owned capability switches")
var rejectedOrphanSwitch = false
do { try clearanceStore.saveCapabilitySettings(switchSettings) } catch { rejectedOrphanSwitch = true }
try require(rejectedOrphanSwitch, "cannot save switches for a forgotten accessory")
let survivingCalibrations = try clearanceStore.groundClearances()
try require(
  survivingCalibrations.map(\.accessoryId) == [clearanceOtherOwner],
  "forget removed another Accessory's calibration")
try clearanceQueue!.close()
try? FileManager.default.removeItem(at: clearanceURL)

try runAlertPresetContract()
try runRideExportContract()
try runRideCsvContract()
try runRideFloatyContract()
try runBucketRoutePreviewContract()
try runRecordingFlushTimerContract()
try runWeatherObservationContract()
try runMaintenanceJobsContract()
try runExternalBatteryContract()
try runRideWeatherBackfillContract()
try runTelemetryChunkContract()
try runRideTrackChunkStoreContract()
try runExternalChunkIngestContract()
try runExternalBoardStateContract()
try runExternalBatchStagingContract()
try runRideSummariesRangeContract()
try runBoardConfigSchemaContract()
try runSyncSchemaContract()
try runSyncActionLogContract()
try runSyncPullApplierContract()
try runSyncChunkBaseContract()

print("recording-contract macOS runtimeMs=\(Int(Date().timeIntervalSince(started) * 1000)) scenario=\(fixture["scenario"]!)")

/// @parity /modules/vescape-core/persistence-jvm/src/test/kotlin/expo/modules/vescapecore/telemetry/BoardConfigSchemaPersistenceHostTest.kt
func runBoardConfigSchemaContract() throws {
  let xml = """
    <ConfigParams>
      <Params>
        <kp>
          <type>1</type>
          <vTx>7</vTx>
          <vTxDoubleScale>10</vTxDoubleScale>
          <longName>Angle P</longName>
          <valDouble>20</valDouble>
        </kp>
        <startup_pushstart_enabled>
          <type>5</type>
          <longName>Push Start</longName>
          <valInt>1</valInt>
        </startup_pushstart_enabled>
      </Params>
      <SerOrder>
        <ser>kp</ser>
        <ser>startup_pushstart_enabled</ser>
      </SerOrder>
      <Grouping>
        <group>
          <groupName>General</groupName>
          <subgroup>
            <subgroupName>Tune</subgroupName>
            <subgroupParams>
              <param>::sep::PID</param>
              <param>kp</param>
              <param>startup_pushstart_enabled</param>
            </subgroupParams>
          </subgroup>
        </group>
      </Grouping>
    </ConfigParams>
    """
  let schema = try RefloatConfigSchemaParser.parse(Array(xml.utf8))
  let url = FileManager.default.temporaryDirectory.appendingPathComponent("vescape-schema-contract-\(UUID()).db")
  defer { try? FileManager.default.removeItem(at: url) }

  var queue = try DatabaseQueue(path: url.path)
  try VescapeDatabase.migrator.migrate(queue)
  let store = BoardConfigStore(dbWriter: queue)

  try queue.write { db in
    try db.execute(
      sql: "INSERT INTO board_config_values (board_id, refloat_base_version, values_json, captured_at) VALUES ('board-a', '1.3', '{\"kp\":20.0,\"startup_pushstart_enabled\":1.0}', 1000)"
    )
  }
  let legacyLoaded = try store.loadLatest(boardId: "board-a")
  try require(legacyLoaded?.schemaHash == nil && legacyLoaded?.schema == nil, "legacy row without schema_hash loads nil schema")

  let freshA = BoardConfigValues(
    boardId: "board-a",
    refloatBaseVersion: "1.3",
    capturedAtMs: 2000,
    freshness: .fresh,
    values: ["kp": 20.0, "startup_pushstart_enabled": true],
    writeBase: BoardConfigWriteBase(schema: schema, rawConfig: [0, 0, 1], packageSignature: 1)
  )
  try store.saveFresh(freshA)
  try require(try store.loadNotice(boardId: "board-a") == nil, "upgrade from 1.0 to true on BOOL field must not raise Change Notice")

  let freshB = BoardConfigValues(
    boardId: "board-b",
    refloatBaseVersion: "1.3",
    capturedAtMs: 3000,
    freshness: .fresh,
    values: ["kp": 22.0, "startup_pushstart_enabled": false],
    writeBase: BoardConfigWriteBase(schema: schema, rawConfig: [0, 0, 0], packageSignature: 1)
  )
  try store.saveFresh(freshB)

  let schemaCount = try queue.read { db in try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM board_config_schemas") }
  let createdAt = try queue.read { db in try Int64.fetchOne(db, sql: "SELECT created_at FROM board_config_schemas WHERE schema_hash = ?", arguments: [schema.hash]) }
  try require(schemaCount == 1, "second board with same XML reuses schema row")
  try require(createdAt == 2000, "existing schema row keeps original created_at")
  try queue.close()

  queue = try DatabaseQueue(path: url.path)
  var corruptSchemaErrors = 0
  let reopenedStore = BoardConfigStore(dbWriter: queue, onInvalidSchemaXml: { _ in corruptSchemaErrors += 1 })
  let loadedB = try reopenedStore.loadLatest(boardId: "board-b")
  try require(loadedB?.schemaHash == schema.hash, "last-known values carry schema_hash after reopen")
  try require(loadedB?.schema == schema, "last-known values carry parsed schema after reopen")
  try require(try reopenedStore.loadSchema(schemaHash: schema.hash) == schema, "loadSchema returns parsed schema")

  try queue.write { db in
    try db.execute(
      sql: "INSERT INTO board_config_schemas (schema_hash, raw_xml, created_at) VALUES ('corrupt-hash', '<not-xml', 4000)"
    )
  }
  try require(try reopenedStore.loadSchema(schemaHash: "corrupt-hash") == nil, "corrupt stored XML returns nil")
  try require(corruptSchemaErrors == 1, "corrupt stored XML reports via onInvalidSchemaXml")

  func rawBytes(_ kp: Double, _ pushStart: Bool) -> [UInt8] {
    let scaled = Int(kp * 10.0)
    return [UInt8((scaled >> 8) & 0xff), UInt8(scaled & 0xff), pushStart ? 1 : 0]
  }
  let revSeed = BoardConfigValues(
    boardId: "board-rev",
    refloatBaseVersion: "1.3",
    capturedAtMs: 5000,
    freshness: .fresh,
    values: ["kp": 20.0, "startup_pushstart_enabled": true],
    writeBase: BoardConfigWriteBase(schema: schema, rawConfig: rawBytes(20.0, true), packageSignature: 99),
    refloatVersion: "1.3.0"
  )
  try reopenedStore.saveFresh(revSeed)
  let afterSeed = try reopenedStore.loadRevisions(boardId: "board-rev")
  try require(afterSeed.count == 1 && afterSeed[0].source == .external && afterSeed[0].changes.isEmpty && afterSeed[0].refloatVersion == "1.3.0", "first read seeds baseline revision")

  try reopenedStore.saveFresh(revSeed)
  try require(try reopenedStore.loadRevisions(boardId: "board-rev").count == 1, "identical read appends no revision")

  let revWrite = BoardConfigValues(
    boardId: "board-rev",
    refloatBaseVersion: "1.3",
    capturedAtMs: 6000,
    freshness: .fresh,
    values: ["kp": 25.0, "startup_pushstart_enabled": true],
    writeBase: BoardConfigWriteBase(schema: schema, rawConfig: rawBytes(25.0, true), packageSignature: 99),
    refloatVersion: "1.3.0"
  )
  try reopenedStore.saveWrite(revWrite, source: .app, tuneProfileId: "profile-trail")
  try reopenedStore.saveWrite(revWrite, source: .app, tuneProfileId: "profile-trail")
  let afterWrite = try reopenedStore.loadRevisions(boardId: "board-rev")
  try require(afterWrite.count == 2 && afterWrite[0].source == .app && afterWrite[0].tuneProfileId == "profile-trail", "verified write appends one app revision")
  try require(afterWrite[0].changes.map(\.fieldId) == ["kp"], "app revision records only changed fields")

  try reopenedStore.setFieldIgnored(boardId: "board-rev", fieldId: "startup_pushstart_enabled", ignored: true)
  let revIgnoredExternal = BoardConfigValues(
    boardId: "board-rev",
    refloatBaseVersion: "1.3",
    capturedAtMs: 7000,
    freshness: .fresh,
    values: ["kp": 25.0, "startup_pushstart_enabled": false],
    writeBase: BoardConfigWriteBase(schema: schema, rawConfig: rawBytes(25.0, false), packageSignature: 99),
    refloatVersion: "1.3.0"
  )
  try reopenedStore.saveFresh(revIgnoredExternal)
  try require(try reopenedStore.loadNotice(boardId: "board-rev") == nil, "ignored field suppresses change notice")
  let afterIgnored = try reopenedStore.loadRevisions(boardId: "board-rev")
  try require(afterIgnored.count == 3 && afterIgnored[0].source == .external && afterIgnored[0].changes.map(\.fieldId) == ["startup_pushstart_enabled"], "ignored field still records external revision")

  try reopenedStore.clear(boardId: "board-rev")
  try require(try reopenedStore.loadLatest(boardId: "board-rev") == nil, "clear removes last-known board config")
  try require(try reopenedStore.loadRevisions(boardId: "board-rev").count == 3, "link integrity clear preserves board config revisions")

  let lightsSchema = try RefloatConfigSchemaParser.parse(Array(xml.replacingOccurrences(of: "startup_pushstart_enabled", with: "leds.on").utf8))
  func lightsValues(_ base: String, kp: Double, ledsOn: Bool, atMs: Int64) -> BoardConfigValues {
    BoardConfigValues(
      boardId: "board-\(base)",
      refloatBaseVersion: base,
      capturedAtMs: atMs,
      freshness: .fresh,
      values: ["kp": kp, "leds.on": ledsOn],
      writeBase: BoardConfigWriteBase(schema: lightsSchema, rawConfig: rawBytes(kp, ledsOn), packageSignature: 99),
      refloatVersion: base
    )
  }
  func readLights(_ base: String, kp: Double, ledsOn: Bool, atMs: Int64) throws -> [String]? {
    try reopenedStore.saveFresh(lightsValues(base, kp: kp, ledsOn: ledsOn, atMs: atMs))
    return try reopenedStore.loadNotice(boardId: "board-\(base)")?.diffs.map(\.fieldId)
  }
  for base in ["1.2.1", "1.2.2"] {
    let boardId = "board-\(base)"
    _ = try readLights(base, kp: 20, ledsOn: true, atMs: 1000)
    try reopenedStore.patch(boardId: boardId, refloatBaseVersion: base, values: ["leds.on": false])
    try require(try readLights(base, kp: 20, ledsOn: true, atMs: 2000) == nil, "\(base): lights reverted by a board restart raised a change notice")
    try require(try readLights(base, kp: 20, ledsOn: false, atMs: 3000) == nil, "\(base): switched lights raised a change notice")
    try require(try reopenedStore.loadRevisions(boardId: boardId).count == 1, "\(base): switched lights appended an external revision")
    try require(try reopenedStore.load(boardId: boardId, refloatBaseVersion: base)?.flag(.ledsOn) == false, "\(base): last-known values lost the lights read from the board")
    try require(try readLights(base, kp: 21, ledsOn: true, atMs: 4000) == ["kp"], "\(base): external change notice must list only the non-lights field")
    try require(try readLights(base, kp: 22, ledsOn: false, atMs: 5000) == ["kp"], "\(base): change notice must leave out lights that changed with another field")
    let revisions = try reopenedStore.loadRevisions(boardId: boardId)
    try require(revisions.count == 3 && revisions[0].changes.map(\.fieldId) == ["kp"], "\(base): external revision must list only the non-lights field")

    try reopenedStore.saveWrite(lightsValues(base, kp: 22, ledsOn: true, atMs: 6000), source: .app)
    try require(try reopenedStore.loadRevisions(boardId: boardId).count == 3, "\(base): app write that only switches lights appended a revision")
    try require(try reopenedStore.load(boardId: boardId, refloatBaseVersion: base)?.flag(.ledsOn) == true, "\(base): last-known values lost the lights written by the app")

    let pendingLights = BoardConfigChangeNotice(
      boardId: boardId,
      detectedAtMs: 7000,
      diffs: [BoardConfigChangeDiff(fieldId: "leds.headlights_on", label: "Headlights On", unit: nil, oldValue: .bool(false), newValue: .bool(true))]
    )
    try queue.write { db in try ConfigNoticeRecord(boardId: boardId, detectedAt: 7000, diffsJson: pendingLights.diffsJson()).save(db) }
    try require(try reopenedStore.loadNotice(boardId: boardId) == nil, "\(base): an already pending lights notice must stay hidden")
  }

  let metaXml = """
    <ConfigParams>
      <Params>
        <kp>
          <type>1</type>
          <vTx>8</vTx>
          <longName>Angle P</longName>
          <valDouble>20</valDouble>
        </kp>
        <meta.is_default>
          <type>5</type>
          <longName>Is Default</longName>
          <valInt>0</valInt>
        </meta.is_default>
      </Params>
      <SerOrder>
        <ser>kp</ser>
        <ser>meta.is_default</ser>
      </SerOrder>
      <Grouping />
    </ConfigParams>
    """
  let metaSchema = try RefloatConfigSchemaParser.parse(Array(metaXml.utf8))
  func metaBytes(_ kp: Float, _ isDefault: Bool) -> [UInt8] {
    let bits = kp.bitPattern
    return [
      UInt8((bits >> 24) & 0xff),
      UInt8((bits >> 16) & 0xff),
      UInt8((bits >> 8) & 0xff),
      UInt8(bits & 0xff),
      isDefault ? 1 : 0,
    ]
  }
  try reopenedStore.saveFresh(BoardConfigValues(
    boardId: "board-dedup",
    refloatBaseVersion: "1.3",
    capturedAtMs: 8000,
    freshness: .fresh,
    values: ["kp": 20.0, "meta.is_default": true],
    writeBase: BoardConfigWriteBase(schema: metaSchema, rawConfig: metaBytes(20.0, true), packageSignature: 10),
    refloatVersion: "1.3.0"
  ))
  try reopenedStore.saveFresh(BoardConfigValues(
    boardId: "board-dedup",
    refloatBaseVersion: "1.3",
    capturedAtMs: 9000,
    freshness: .fresh,
    values: ["kp": 20.0, "meta.is_default": false],
    writeBase: BoardConfigWriteBase(schema: metaSchema, rawConfig: metaBytes(20.0, false), packageSignature: 10),
    refloatVersion: "1.3.0"
  ))
  try require(try reopenedStore.loadRevisions(boardId: "board-dedup").count == 1, "only meta.is_default changed must deduplicate")

  try reopenedStore.saveFresh(BoardConfigValues(
    boardId: "board-dedup",
    refloatBaseVersion: "1.3",
    capturedAtMs: 10_000,
    freshness: .fresh,
    values: ["kp": 20.0, "meta.is_default": false],
    writeBase: BoardConfigWriteBase(schema: metaSchema, rawConfig: metaBytes(20.0, false), packageSignature: 11),
    refloatVersion: "1.3.0"
  ))
  try require(try reopenedStore.loadRevisions(boardId: "board-dedup").count == 2, "package signature change must record revision")

  let tinyFloat = Float(bitPattern: Float(20.0).bitPattern + 1)
  try reopenedStore.saveFresh(BoardConfigValues(
    boardId: "board-dedup",
    refloatBaseVersion: "1.3",
    capturedAtMs: 11_000,
    freshness: .fresh,
    values: ["kp": Double(tinyFloat), "meta.is_default": false],
    writeBase: BoardConfigWriteBase(schema: metaSchema, rawConfig: metaBytes(tinyFloat, false), packageSignature: 11),
    refloatVersion: "1.3.0"
  ))
  try require(try reopenedStore.loadRevisions(boardId: "board-dedup").count == 3, "sub-1e-6 wire change must record revision")

  let metaSchemaV2 = try RefloatConfigSchemaParser.parse(Array(metaXml.replacingOccurrences(of: "Angle P", with: "Angle P v2").utf8))
  try reopenedStore.saveFresh(BoardConfigValues(
    boardId: "board-dedup",
    refloatBaseVersion: "1.3",
    capturedAtMs: 12_000,
    freshness: .fresh,
    values: ["kp": Double(tinyFloat), "meta.is_default": false],
    writeBase: BoardConfigWriteBase(schema: metaSchemaV2, rawConfig: metaBytes(tinyFloat, false), packageSignature: 11),
    refloatVersion: "1.3.1"
  ))
  try require(try reopenedStore.loadRevisions(boardId: "board-dedup").count == 4, "schema hash change must record revision")

  try queue.write { db in
    try db.execute(
      sql: "INSERT INTO tune_profiles (id, board_id, refloat_base_version, name, fields_json, created_at, updated_at) VALUES ('legacy-tune', 'board-tune', '1.3', 'Main', '{\"kp\":18.0}', 500, 500)"
    )
  }
  let tuneRead = BoardConfigValues(
    boardId: "board-tune",
    refloatBaseVersion: "1.3",
    capturedAtMs: 13_000,
    freshness: .fresh,
    values: ["kp": 20.0, "startup_pushstart_enabled": true],
    writeBase: BoardConfigWriteBase(schema: schema, rawConfig: [0, 200, 1], packageSignature: 1)
  )
  let firstTuneSave = try reopenedStore.saveFresh(tuneRead)
  let filled = try queue.read { db in
    try Row.fetchOne(db, sql: "SELECT fields_json, updated_at FROM tune_profiles WHERE id = 'legacy-tune'")
  }
  let filledFields = try JSONSerialization.jsonObject(with: Data((filled?["fields_json"] as String? ?? "{}").utf8)) as? [String: Any]
  try require((filledFields?["kp"] as? NSNumber)?.doubleValue == 18.0, "fill-in keeps the profile's own Tune values")
  try require((filledFields?["startup_pushstart_enabled"] as? Bool) == true, "fill-in adds Tune fields missing from a saved profile")
  try require((filled?["updated_at"] as Int64?) == 500, "fill-in keeps the profile's updated_at")
  try require(firstTuneSave.tuneProfilesCompleted, "fill-in reports tuneProfilesCompleted after commit")
  let secondTuneSave = try reopenedStore.saveFresh(tuneRead)
  try require(!secondTuneSave.tuneProfilesCompleted, "complete profiles do not report tuneProfilesCompleted again")
  try queue.close()
}

private extension String {
  mutating func replace(_ target: String, with replacement: String, maxReplacements: Int) {
    guard maxReplacements > 0, let range = range(of: target, options: .backwards) else { return }
    replaceSubrange(range, with: replacement)
  }
}
