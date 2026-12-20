package expo.modules.vescapecore.runtime

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * @parity /modules/vescape-core/ios/runtime/SessionEventRouterTests.swift
 */
class SessionEventRouterTest {
  @Test
  fun routesEventsToOwningModuleAndPreservesReplacementOnLateUnregister() {
    val router = SessionEventRouter()
    val oldConfig = Any()
    val newConfig = Any()
    val social = Any()
    val received = mutableListOf<String>()

    router.register("config", oldConfig, setOf("onBoardLights")) { name, _ ->
      received.add("old:$name")
    }
    router.register("social", social, setOf("onRideTogetherError")) { name, _ ->
      received.add("social:$name")
    }
    router.register("config", newConfig, setOf("onBoardLights")) { name, _ ->
      received.add("new:$name")
    }

    router.unregister("config", oldConfig)
    router.dispatch("onBoardLights", emptyMap())
    router.dispatch("onRideTogetherError", emptyMap())
    assertEquals(listOf("new:onBoardLights", "social:onRideTogetherError"), received)

    router.unregister("config", newConfig)
    router.dispatch("onBoardLights", emptyMap())
    assertEquals(listOf("new:onBoardLights", "social:onRideTogetherError"), received)
  }
}
