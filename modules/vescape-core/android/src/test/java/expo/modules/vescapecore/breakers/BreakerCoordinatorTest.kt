package expo.modules.vescapecore.breakers

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * @parity /modules/vescape-core/ios/breakers/BreakerCoordinatorTests.swift
 */
class BreakerCoordinatorTest {
  @Test
  fun `loads persisted breakers for matching app version and treats unknown keys as off`() {
    val coordinator = BreakerCoordinator(
      installedVersion = "0.112.0",
      stored = """{"version":"0.112.0","keys":["crew-map","beta-route"]}""",
      store = {},
      allowOverrides = false,
    )

    assertTrue(coordinator.isEnabled("crew-map"))
    assertTrue(coordinator.isEnabled("beta-route"))
    assertFalse(coordinator.isEnabled("unknown-key"))
    assertEquals(setOf("crew-map", "beta-route"), coordinator.current.breakers)
  }

  @Test
  fun `starts empty when persisted breakers belong to a different app version`() {
    val coordinator = BreakerCoordinator(
      installedVersion = "0.113.0",
      stored = """{"version":"0.112.0","keys":["crew-map"]}""",
      store = {},
      allowOverrides = false,
    )

    assertFalse(coordinator.isEnabled("crew-map"))
    assertEquals(emptySet<String>(), coordinator.current.breakers)
  }

  @Test
  fun `absent remote breakers keeps persisted state instead of tripping`() {
    var writes = 0
    val coordinator = BreakerCoordinator(
      installedVersion = "0.112.0",
      stored = """{"version":"0.112.0","keys":["crew-map"]}""",
      store = { writes += 1 },
      allowOverrides = false,
    )

    coordinator.onRemoteBreakers(null)

    assertTrue(coordinator.isEnabled("crew-map"))
    assertEquals(0, writes)
  }

  @Test
  fun `empty remote breakers replaces and persists the version-bound tripped set`() {
    val persisted = mutableListOf<String>()
    val seen = mutableListOf<Set<String>>()
    val coordinator = BreakerCoordinator(
      installedVersion = "0.112.0",
      stored = """{"version":"0.112.0","keys":["crew-map"]}""",
      store = { persisted.add(it) },
      allowOverrides = false,
    )
    coordinator.addChangeListener { seen.add(it.breakers) }

    coordinator.onRemoteBreakers(emptySet())

    assertFalse(coordinator.isEnabled("crew-map"))
    assertEquals(1, persisted.size)
    assertEquals("0.112.0", JSONObject(persisted[0]).getString("version"))
    assertEquals(emptySet<String>(), BreakerCoordinator.parseStoredKeys(persisted[0], "0.112.0"))
    assertEquals(listOf(emptySet<String>()), seen)
  }

  @Test
  fun `overrides work only when allowed and never mutate persisted remote state`() {
    val persisted = mutableListOf<String>()
    val debugCoordinator = BreakerCoordinator(
      installedVersion = "0.112.0",
      stored = """{"version":"0.112.0","keys":["crew-map"]}""",
      store = { persisted.add(it) },
      allowOverrides = true,
    )

    debugCoordinator.setOverride("crew-map", false)
    debugCoordinator.setOverride("new-feature", true)
    assertFalse(debugCoordinator.isEnabled("crew-map"))
    assertTrue(debugCoordinator.isEnabled("new-feature"))
    assertEquals(setOf("crew-map"), debugCoordinator.current.remote)
    assertEquals(mapOf("crew-map" to false, "new-feature" to true), debugCoordinator.current.overrides)
    assertEquals(emptyList<String>(), persisted)

    debugCoordinator.setOverride("crew-map", null)
    assertTrue(debugCoordinator.isEnabled("crew-map"))

    val releaseCoordinator = BreakerCoordinator(
      installedVersion = "0.112.0",
      stored = """{"version":"0.112.0","keys":["crew-map"]}""",
      store = {},
      allowOverrides = false,
    )
    releaseCoordinator.setOverride("crew-map", false)
    releaseCoordinator.setOverride("new-feature", true)
    assertTrue(releaseCoordinator.isEnabled("crew-map"))
    assertFalse(releaseCoordinator.isEnabled("new-feature"))
    assertEquals(emptyMap<String, Boolean>(), releaseCoordinator.current.overrides)
  }
}
