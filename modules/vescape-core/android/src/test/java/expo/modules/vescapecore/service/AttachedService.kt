package expo.modules.vescapecore.service

import expo.modules.vescapecore.connection.BoardSessionController
import org.robolectric.Robolectric

internal fun attachedService(): CoreForegroundService {
    val service = Robolectric.buildService(CoreForegroundService::class.java).get()
    CoreForegroundService::class.java.getDeclaredField("controller").apply { isAccessible = true }
        .set(service, BoardSessionController(service))
    BoardSessionHost.attach(service)
    return service
}
