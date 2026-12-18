import XCTest
import GRDB
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/telemetry/AppSettingsMapPreferencesTest.kt
final class AppDataRepositorySettingsTests: XCTestCase {
  func testInvalidRequiredJsonPreservesExistingSetting() throws {
    let queue = try DatabaseQueue()
    try queue.write { db in
      try db.execute(sql: "CREATE TABLE app_settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at INTEGER NOT NULL)")
      try db.execute(sql: "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('custom', '\"old\"', 1)")
    }
    let repository = AppDataRepository.forTesting(dbWriter: queue)

    XCTAssertThrowsError(try repository.updateSetting("custom", rawValue: Double.nan))
    let stored = try queue.read { db in
      try String.fetchOne(db, sql: "SELECT value_json FROM app_settings WHERE key = 'custom'")
    }
    XCTAssertEqual(stored, "\"old\"")
  }
  func testDismissedCommunityMessageIdsDefaultEmpty() {
    XCTAssertEqual(AppDataRepository.defaultSettings["dismissedCommunityMessageIds"] as? [String], [])
  }

  func testThemeModeAcceptsSupportedModesOnly() {
    XCTAssertEqual(AppDataRepository.themeMode("system"), "system")
    XCTAssertEqual(AppDataRepository.themeMode("light"), "light")
    XCTAssertEqual(AppDataRepository.themeMode("dark"), "dark")
    XCTAssertEqual(AppDataRepository.themeMode("sun"), "sun")
    XCTAssertNil(AppDataRepository.themeMode("automatic"))
    XCTAssertNil(AppDataRepository.themeMode(false))
  }

  func testDismissedCommunityMessageIdsKeepsNonEmptyStringsAndDedupes() {
    XCTAssertEqual(AppDataRepository.dismissedCommunityMessageIds(["a", "b", "a"]), ["a", "b"])
    XCTAssertEqual(AppDataRepository.dismissedCommunityMessageIds(["a", "", 3, NSNull()]), ["a"])
  }

  func testDismissedCommunityMessageIdsNormalizesEmptyAndRejectsNonLists() {
    XCTAssertEqual(AppDataRepository.dismissedCommunityMessageIds([Any]()), [])
    XCTAssertEqual(AppDataRepository.dismissedCommunityMessageIds(["", 1]), [])
    XCTAssertNil(AppDataRepository.dismissedCommunityMessageIds("a"))
    let normalized = AppDataRepository.normalizeSettings(["dismissedCommunityMessageIds": "a"])
    XCTAssertEqual(normalized["dismissedCommunityMessageIds"] as? [String], [])
  }

  func testPinnedBoardControlsDefaultEmpty() {
    XCTAssertEqual(AppDataRepository.defaultSettings["pinnedBoardControls"] as? [String], [])
  }

  func testPinnedBoardControlsKeepsKnownControlsAndDedupes() {
    XCTAssertEqual(
      AppDataRepository.pinnedBoardControls(["main-lights", "tilt", "main-lights", "legal"]),
      ["main-lights", "tilt", "legal"]
    )
    XCTAssertEqual(
      AppDataRepository.pinnedBoardControls(["tune", "unknown", "", 3, NSNull(), "move"]),
      ["tune", "move"]
    )
  }

  func testPinnedBoardControlsExpandsLegacyLightsWithoutCombiningNewPins() {
    XCTAssertEqual(
      AppDataRepository.pinnedBoardControls(["lights", "headlight", "move"]),
      ["main-lights", "headlight", "move"]
    )
    XCTAssertEqual(AppDataRepository.pinnedBoardControls(["headlight"]), ["headlight"])
  }

  func testPinnedBoardControlsNormalizesEmptyAndRejectsNonLists() {
    XCTAssertEqual(AppDataRepository.pinnedBoardControls([Any]()), [])
    XCTAssertEqual(AppDataRepository.pinnedBoardControls(["unknown", 1]), [])
    XCTAssertNil(AppDataRepository.pinnedBoardControls("lights"))
    let normalized = AppDataRepository.normalizeSettings(["pinnedBoardControls": "lights"])
    XCTAssertEqual(normalized["pinnedBoardControls"] as? [String], [])
  }
}
