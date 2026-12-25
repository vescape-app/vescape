package expo.modules.vescapecore.protocol

import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.os.DeadObjectException
import android.os.Handler
import android.os.Looper
import app.vescape.core.connection.SessionTransportListener
import app.vescape.core.protocol.VescPacketCodec
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.ArgumentMatchers.any
import org.mockito.ArgumentMatchers.anyInt
import org.mockito.Mockito.mock
import org.mockito.Mockito.never
import org.mockito.Mockito.verify
import org.mockito.Mockito.`when`
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.time.Duration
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
            listener = listener,
            dispatchListener = { it() },
        )
        client.setField("gatt", gatt)
        val callback = client.getField("gattCallback") as BluetoothGattCallback

        callback.onServicesDiscovered(gatt, BluetoothGatt.GATT_SUCCESS)

        assertEquals(listOf(false), disconnects)
        assertNull(client.getField("cccdTimeout"))
    }

    @Test
    fun `traffic log sees link states and accepted writes but not refused ones`() {
        val gatt = mock(BluetoothGatt::class.java)
        `when`(gatt.writeCharacteristic(any(), any(), anyInt()))
            .thenReturn(BluetoothStatusCodes.ERROR_GATT_WRITE_REQUEST_BUSY)
            .thenReturn(BluetoothStatusCodes.SUCCESS)
        val states = mutableListOf<Pair<Int, Int>>()
        val written = mutableListOf<ByteArray>()
        val client = VescGattClient(
            context = RuntimeEnvironment.getApplication(),
            handler = Handler(Looper.getMainLooper()),
            listener = listener,
            dispatchListener = { it() },
            trafficLog = object : GattTrafficLog {
                override fun onConnectionState(newState: Int, status: Int) {
                    states += newState to status
                }
                override fun onWritten(bytes: ByteArray) {
                    written += bytes
                }
            },
        )
        client.setField("gatt", gatt)
        client.setField(
            "txChar",
            BluetoothGattCharacteristic(UUID.randomUUID(), BluetoothGattCharacteristic.PROPERTY_WRITE, 0),
        )
        val callback = client.getField("gattCallback") as BluetoothGattCallback

        callback.onConnectionStateChange(gatt, BluetoothGatt.GATT_SUCCESS, BluetoothProfile.STATE_CONNECTED)
        client.sendPayload(byteArrayOf(4))

        assertEquals(listOf(BluetoothProfile.STATE_CONNECTED to BluetoothGatt.GATT_SUCCESS), states)
        assertEquals(0, written.size)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(25))
        assertEquals(listOf(VescPacketCodec.encode(byteArrayOf(4)).toList()), written.map { it.toList() })
    }

    private fun connectedClient(gatt: BluetoothGatt): Pair<VescGattClient, BluetoothGattCallback> {
        val client = VescGattClient(
            context = RuntimeEnvironment.getApplication(),
            handler = Handler(Looper.getMainLooper()),
            listener = listener,
            dispatchListener = { it() },
        )
        client.setField("gatt", gatt)
        val callback = client.getField("gattCallback") as BluetoothGattCallback
        callback.onConnectionStateChange(gatt, BluetoothGatt.GATT_SUCCESS, BluetoothProfile.STATE_CONNECTED)
        return client to callback
    }

    @Test
    fun `release reports only after the stack confirms the link is down`() {
        val gatt = mock(BluetoothGatt::class.java)
        val (client, callback) = connectedClient(gatt)
        var released = 0

        client.release { released += 1 }
        client.release { released += 1 }
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(0, released)
        verify(gatt).disconnect()
        verify(gatt, never()).close()

        callback.onConnectionStateChange(gatt, BluetoothGatt.GATT_SUCCESS, BluetoothProfile.STATE_DISCONNECTED)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(2, released)
        verify(gatt).close()
        assertEquals(emptyList<Boolean>(), disconnects)
    }

    @Test
    fun `release gives up waiting for a silent stack`() {
        val gatt = mock(BluetoothGatt::class.java)
        val (client, _) = connectedClient(gatt)
        var released = 0

        client.release { released += 1 }
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(2))
        assertEquals(1, released)
        verify(gatt).close()

        client.release { released += 1 }
        assertEquals(2, released)
    }

    private fun VescGattClient.setField(name: String, value: Any) {
        VescGattClient::class.java.getDeclaredField(name).apply { isAccessible = true }.set(this, value)
    }

    private fun VescGattClient.getField(name: String): Any? =
        VescGattClient::class.java.getDeclaredField(name).apply { isAccessible = true }.get(this)
}
