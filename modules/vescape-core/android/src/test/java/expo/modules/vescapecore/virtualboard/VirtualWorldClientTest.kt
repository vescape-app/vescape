package expo.modules.vescapecore.virtualboard

import android.os.Handler
import android.os.Looper
import okhttp3.Request
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.IOException

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class VirtualWorldClientTest {
    @Test
    fun `reconnect after failure reports released state again if the hub is still unreachable`() {
        val context = RuntimeEnvironment.getApplication()
        VirtualHubStore.setOverrideUrl(context, "http://127.0.0.1:7878")
        val handler = Handler(Looper.getMainLooper())
        val listeners = mutableListOf<Pair<WebSocket, WebSocketListener>>()
        val factory = WebSocket.Factory { request, listener ->
            val socket = FakeWebSocket(request)
            listeners += socket to listener
            socket
        }
        val states = mutableListOf<VirtualWorldState>()
        val client = VirtualWorldClient(
            context = context,
            handler = handler,
            onState = { states += it },
            onLocation = {},
            onHeading = {},
            sockets = factory,
        )
        try {
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals(1, listeners.size)
            val (firstSocket, firstListener) = listeners[0]
            firstListener.onFailure(firstSocket, IOException("refused"), null)
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals(listOf(VirtualWorldState(gpsActive = false, headingDeg = null)), states)

            client.reconnect()
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals(2, listeners.size)
            val (secondSocket, secondListener) = listeners[1]
            secondListener.onFailure(secondSocket, IOException("still refused"), null)
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals(
                listOf(
                    VirtualWorldState(gpsActive = false, headingDeg = null),
                    VirtualWorldState(gpsActive = false, headingDeg = null),
                ),
                states,
            )
        } finally {
            client.stop(notify = false)
            VirtualHubStore.setOverrideUrl(context, null)
        }
    }

    private class FakeWebSocket(private val req: Request) : WebSocket {
        override fun request(): Request = req
        override fun queueSize(): Long = 0L
        override fun send(text: String): Boolean = true
        override fun send(bytes: ByteString): Boolean = true
        override fun close(code: Int, reason: String?): Boolean = true
        override fun cancel() {}
    }
}
