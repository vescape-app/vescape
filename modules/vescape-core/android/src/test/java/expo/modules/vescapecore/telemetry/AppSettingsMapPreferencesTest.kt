package expo.modules.vescapecore.telemetry

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AppSettingsMapPreferencesTest {
  @Test
  fun liveHistoryLimitValidationAcceptsAndClampsNumericMinutes() {
    assertEquals(5, validLiveHistoryLimitMinutes(5))
    assertEquals(1, validLiveHistoryLimitMinutes(-1))
    assertEquals(50, validLiveHistoryLimitMinutes(120))
    assertNull(validLiveHistoryLimitMinutes("5"))
  }

  @Test
  fun mapStyleValidationAcceptsSupportedBasemapsOnly() {
    assertEquals("onedark", validMapStyleKey("onedark"))
    assertEquals("outdoors", validMapStyleKey("outdoors"))
    assertEquals("satellite", validMapStyleKey("satellite"))
    assertEquals("mapy", validMapStyleKey("mapy"))
    assertNull(validMapStyleKey("invalid"))
    assertNull(validMapStyleKey(1))
  }

  @Test
  fun themeModeValidationAcceptsSupportedModesOnly() {
    assertEquals("system", validThemeMode("system"))
    assertEquals("light", validThemeMode("light"))
    assertEquals("dark", validThemeMode("dark"))
    assertEquals("sun", validThemeMode("sun"))
    assertNull(validThemeMode("automatic"))
    assertNull(validThemeMode(false))
  }

  @Test
  fun navigationValidationAcceptsSupportedModesOnly() {
    assertEquals("northUp", validMapOrientationMode("northUp"))
    assertEquals("gpsHeading", validMapOrientationMode("gpsHeading"))
    assertEquals("phoneHeading", validMapOrientationMode("phoneHeading"))
    assertEquals("freeRotate", validMapOrientationMode("freeRotate"))
    assertNull(validMapOrientationMode("bearing"))
    assertNull(validMapOrientationMode(false))
  }

  @Test
  fun dismissedCommunityMessageIdsKeepsNonEmptyStringsAndDedupes() {
    assertEquals(listOf("a", "b"), validDismissedCommunityMessageIds(listOf("a", "b", "a")))
    assertEquals(listOf("a"), validDismissedCommunityMessageIds(listOf("a", "", 3, null)))
  }

  @Test
  fun dismissedCommunityMessageIdsDefaultsToEmptyForValidButEmptyAndRejectsNonLists() {
    assertEquals(emptyList<String>(), validDismissedCommunityMessageIds(emptyList<Any?>()))
    assertEquals(emptyList<String>(), validDismissedCommunityMessageIds(listOf("", 1)))
    assertNull(validDismissedCommunityMessageIds("a"))
    assertNull(validDismissedCommunityMessageIds(42))
  }

  @Test
  fun pinnedBoardControlsKeepsKnownControlsAndDedupes() {
    assertEquals(
      listOf("main-lights", "tilt", "legal"),
      validPinnedBoardControls(listOf("main-lights", "tilt", "main-lights", "legal")),
    )
    assertEquals(
      listOf("tune", "move"),
      validPinnedBoardControls(listOf("tune", "unknown", "", 3, null, "move")),
    )
  }

  @Test
  fun pinnedBoardControlsExpandsLegacyLightsWithoutCombiningNewPins() {
    assertEquals(
      listOf("main-lights", "headlight", "move"),
      validPinnedBoardControls(listOf("lights", "headlight", "move")),
    )
    assertEquals(listOf("headlight"), validPinnedBoardControls(listOf("headlight")))
  }

  @Test
  fun pinnedBoardControlsDefaultsToEmptyForValidListsAndRejectsNonLists() {
    assertEquals(emptyList<String>(), validPinnedBoardControls(emptyList<Any?>()))
    assertEquals(emptyList<String>(), validPinnedBoardControls(listOf("unknown", 1)))
    assertNull(validPinnedBoardControls("lights"))
    assertNull(validPinnedBoardControls(42))
  }
}
