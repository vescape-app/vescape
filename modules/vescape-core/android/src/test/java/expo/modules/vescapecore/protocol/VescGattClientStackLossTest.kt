package expo.modules.vescapecore.protocol

import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCharacteristic
import android.os.DeadObjectException
import android.os.Handler
import android.os.Looper
import app.vescape.core.connection.SessionTransportListener
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.ArgumentMatchers.any
import org.mockito.ArgumentMatchers.anyInt
import org.mockito.Mockito.mock
import org.mockito.Mockito.`when`
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.util.UUID

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class VescGattClientStackLossTest {
    private val disconnects = mutableListOf<Boolean>()

    private val listener = object : SessionTransportListener {
        override fun onTransportConnected() = Unit
        override fun onTransportSubscribing() = Unit
        override fun onTransportReady() = Unit
        override fun onTransportDisconnected(intentional: Boolean, status: Int?, message: String?) {
            disconnects += intentional
        }
        override fun onTransportFailure(code: String, message: String) = Unit
        override fun onTransportBytes(chunk: ByteArray) = Unit
    }

    @Test
    fun `write after the Bluetooth stack dies drops the link instead of crashing`() {
        val gatt = mock(BluetoothGatt::class.java)
        `when`(gatt.writeCharacteristic(any(), any(), anyInt()))
            .thenThrow(RuntimeException(DeadObjectException()))
        val client = VescGattClient(
            context = RuntimeEnvironment.getApplication(),
            handler = Handler(Looper.getMainLooper()),
            recorder = { null },
            listener = listener,
            dispatchListener = { it() },
        )
        client.setField("gatt", gatt)
        client.setField(
            "txChar",
            BluetoothGattCharacteristic(UUID.randomUUID(), BluetoothGattCharacteristic.PROPERTY_WRITE, 0),
        )

        client.sendPayload(byteArrayOf(4))

        assertEquals(listOf(false), disconnects)
        assertFalse(client.sendPayload(byteArrayOf(4)))
    }

    private fun VescGattClient.setField(name: String, value: Any) {
        VescGattClient::class.java.getDeclaredField(name).apply { isAccessible = true }.set(this, value)
    }
}
