import VescapeCore
import GRDB
import XCTest
@testable import VescapeNative

final class LastGpsLocationPersistenceTests: XCTestCase {
  func testPreciseWritesAreThrottledAndSurviveRepositoryRecreation() throws {
    let db = try DatabaseQueue()
    try db.write { db in
      try db.execute(sql: "CREATE TABLE app_settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at INTEGER NOT NULL)")
    }
    let repository = AppDataRepository.forTesting(dbWriter: db)
    let queue = DispatchQueue(label: "last-gps-test")
    var now: Int64 = 100_000
    let persistence = LastGpsLocationPersistence(appData: repository, queue: queue, nowMs: { now })
    func fix(_ latitude: Double, precise: Bool = true, timestamp: Int64 = 1_000, force: Bool = false) {
      persistence.onLocationUpdated(TelemetryLocationCapture(
        latitude: latitude, longitude: -latitude, speedMps: nil, bearingDeg: nil,
        accuracyM: precise ? 5 : 100, altitudeM: nil, timestamp: timestamp, precise: precise
      ), force: force)
      queue.sync {}
    }
    func assertStored(_ latitude: Double, timestamp: Int64 = 1_000, file: StaticString = #filePath, line: UInt = #line) throws {
      let settings = try AppDataRepository.forTesting(dbWriter: db).getSettings()
      let stored = settings["lastGpsLocation"] as? [String: Any]
      XCTAssertEqual(stored?["latitude"] as? Double, latitude, file: file, line: line)
      XCTAssertEqual(stored?["longitude"] as? Double, -latitude, file: file, line: line)
      XCTAssertEqual((stored?["timestamp"] as? NSNumber)?.int64Value, timestamp, file: file, line: line)
    }

    fix(50, precise: false)
    XCTAssertNil(try repository.getSettings()["lastGpsLocation"] as? [String: Any])
    fix(51, timestamp: 10_000)
    try assertStored(51, timestamp: 10_000)
    now += 29_999
    fix(52, timestamp: 39_999)
    try assertStored(51, timestamp: 10_000)
    now += 1
    fix(53, precise: false, timestamp: 40_000)
    try assertStored(51, timestamp: 10_000)
    fix(54, timestamp: 40_001)
    try assertStored(54, timestamp: 40_001)
    now += 5_000
    fix(55, timestamp: 45_001, force: true)
    try assertStored(55, timestamp: 45_001)
  }

  func testLegacyKeysFallbackUsesUpdatedAtAndClearsOnNextWrite() throws {
    let db = try DatabaseQueue()
    try db.write { db in
      try db.execute(sql: "CREATE TABLE app_settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at INTEGER NOT NULL)")
      try db.execute(
        sql: "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('lastGpsLatitude', '52.2', 123000), ('lastGpsLongitude', '21.0', 125000)"
      )
    }
    let repository = AppDataRepository.forTesting(dbWriter: db)
    let legacy = try repository.getSettings()["lastGpsLocation"] as? [String: Any]
    XCTAssertEqual(legacy?["latitude"] as? Double, 52.2)
    XCTAssertEqual(legacy?["longitude"] as? Double, 21.0)
    XCTAssertEqual((legacy?["timestamp"] as? NSNumber)?.int64Value, 125_000)

    try repository.updateLastGpsLocation(latitude: 50.1, longitude: 19.9, timestamp: 200_000)
    let updated = try repository.getSettings()["lastGpsLocation"] as? [String: Any]
    XCTAssertEqual(updated?["latitude"] as? Double, 50.1)
    XCTAssertEqual((updated?["timestamp"] as? NSNumber)?.int64Value, 200_000)
    let legacyCount = try db.read { db in
      try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM app_settings WHERE key IN ('lastGpsLatitude', 'lastGpsLongitude')")
    }
    XCTAssertEqual(legacyCount, 0)
  }
}
