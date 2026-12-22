package expo.modules.vescapecore.protocol

import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattService
import android.os.DeadObjectException
import android.os.Handler
import android.os.Looper
import app.vescape.core.connection.SessionTransportListener
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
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

    @Test
    fun `writeCccd after the Bluetooth stack dies drops the link without scheduling cccdTimeout`() {
        val gatt = mock(BluetoothGatt::class.java)
        val service = BluetoothGattService(NUS_SERVICE_UUID, BluetoothGattService.SERVICE_TYPE_PRIMARY)
        val tx = BluetoothGattCharacteristic(
            UUID.fromString("6e400002-b5a3-f393-e0a9-e50e24dcca9e"),
            BluetoothGattCharacteristic.PROPERTY_WRITE,
            0,
        )
        val rx = BluetoothGattCharacteristic(
            UUID.fromString("6e400003-b5a3-f393-e0a9-e50e24dcca9e"),
            BluetoothGattCharacteristic.PROPERTY_NOTIFY,
            0,
        )
        val rxCccd = BluetoothGattDescriptor(
            UUID.fromString("00002902-0000-1000-8000-00805f9b34fb"),
            BluetoothGattDescriptor.PERMISSION_WRITE,
        )
        rx.addDescriptor(rxCccd)
        service.addCharacteristic(tx)
        service.addCharacteristic(rx)
        `when`(gatt.getService(NUS_SERVICE_UUID)).thenReturn(service)
        `when`(gatt.writeDescriptor(any(), any()))
            .thenThrow(RuntimeException(DeadObjectException()))
        val client = VescGattClient(
            context = RuntimeEnvironment.getApplication(),
            handler = Handler(Looper.getMainLooper()),
            recorder = { null },
            listener = listener,
            dispatchListener = { it() },
        )
        client.setField("gatt", gatt)
        val callback = client.getField("gattCallback") as BluetoothGattCallback

        callback.onServicesDiscovered(gatt, BluetoothGatt.GATT_SUCCESS)

        assertEquals(listOf(false), disconnects)
        assertNull(client.getField("cccdTimeout"))
    }

    private fun VescGattClient.setField(name: String, value: Any) {
        VescGattClient::class.java.getDeclaredField(name).apply { isAccessible = true }.set(this, value)
    }

    private fun VescGattClient.getField(name: String): Any? =
        VescGattClient::class.java.getDeclaredField(name).apply { isAccessible = true }.get(this)
}
