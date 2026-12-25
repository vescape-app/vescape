package expo.modules.vescapecore.protocol

import app.vescape.core.connection.SessionTransport
import app.vescape.core.connection.SessionTransportListener
import app.vescape.core.protocol.VescPacketCodec
import app.vescape.core.protocol.VescWriteQueue
import expo.modules.vescapecore.service.VESC_SESSION_TAG

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.content.Context
import android.os.Build
import android.os.DeadObjectException
import android.os.Handler
import android.util.Log
import java.util.UUID
import androidx.annotation.AnyThread
import androidx.annotation.BinderThread
import androidx.annotation.MainThread

internal val NUS_SERVICE_UUID: UUID = UUID.fromString("6e400001-b5a3-f393-e0a9-e50e24dcca9e")
private val NUS_TX_UUID = UUID.fromString("6e400002-b5a3-f393-e0a9-e50e24dcca9e")
private val NUS_RX_UUID = UUID.fromString("6e400003-b5a3-f393-e0a9-e50e24dcca9e")
private val CCCD_UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")

private const val RELEASE_TIMEOUT_MS = 2_000L

@AnyThread
internal interface GattTrafficLog {
    fun onConnectionState(newState: Int, status: Int)
    fun onWritten(bytes: ByteArray)
}

// @parity /modules/vescape-core/ios/protocol/VescGattClient.swift
@SuppressLint("MissingPermission")
internal class VescGattClient(
    private val context: Context,
    private val handler: Handler,
    private val listener: SessionTransportListener,
    private val dispatchListener: ((() -> Unit) -> Unit) = { handler.post(it) },
    private val trafficLog: GattTrafficLog? = null,
) : SessionTransport {
    private var gatt: BluetoothGatt? = null
    private var txChar: BluetoothGattCharacteristic? = null
    private var pendingCccdWrites = 0
    // @parity /modules/vescape-core/ios/protocol/VescGattClient.swift `notifyTimeout`
    private var cccdTimeout: Runnable? = null
    private var writeRetry: Runnable? = null
    private var intentionalDisconnect = false
    private val writeQueue = VescWriteQueue()
    @Volatile private var linkUp = false
    @Volatile private var release: GattRelease? = null

    private class GattRelease(val gatt: BluetoothGatt, val waiters: MutableList<() -> Unit>) {
        lateinit var timeout: Runnable
    }

    override fun connect(deviceId: String) {
        val adapter = (context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager).adapter
        val device = adapter.getRemoteDevice(deviceId)
        Log.d(VESC_SESSION_TAG, "gatt connect request device=${device.address}")
        if (gatt != null) disconnect(intentional = true)
        intentionalDisconnect = false
        gatt = device.connectGatt(context, false, gattCallback, BluetoothDevice.TRANSPORT_LE)
    }

    override fun sendPayload(payload: ByteArray, tag: String?): Boolean {
        if (gatt == null || txChar == null) return false
        writeQueue.enqueueNormal(VescPacketCodec.encode(payload), tag = tag)
        drainWriteQueue()
        return true
    }

    override fun cancelQueuedPayloads(tag: String) {
        writeQueue.dropNormal(tag)
    }

    override fun sendRemoteInput(payload: ByteArray, urgent: Boolean): Boolean {
        if (gatt == null || txChar == null) return false
        writeQueue.replaceRemoteInput(VescPacketCodec.encode(payload), urgent)
        drainWriteQueue()
        return true
    }

    override fun disconnect(intentional: Boolean) {
        linkUp = false
        try {
            cancelPendingWork()
            if (intentional && gatt != null) intentionalDisconnect = true
            gatt?.disconnect()
            gatt?.close()
        } catch (e: Exception) {
            Log.w(VESC_SESSION_TAG, "GATT cleanup failed: ${e.message}")
        }
        gatt = null
        txChar = null
    }

    // TODO(watchOS parity): waiting for the Board link to drop arrives with #843.
    @MainThread
    fun release(onReleased: () -> Unit) {
        release?.let {
            it.waiters.add(onReleased)
            return
        }
        val target = gatt
        if (target == null || !linkUp) {
            disconnect(intentional = true)
            onReleased()
            return
        }
        val next = GattRelease(target, mutableListOf(onReleased))
        next.timeout = Runnable {
            Log.w(VESC_SESSION_TAG, "GATT release timed out, closing")
            finishRelease(next)
        }
        release = next
        cancelPendingWork()
        linkUp = false
        gatt = null
        txChar = null
        handler.postDelayed(next.timeout, RELEASE_TIMEOUT_MS)
        try {
            target.disconnect()
        } catch (e: RuntimeException) {
            Log.w(VESC_SESSION_TAG, "GATT release failed: ${e.message}")
            finishRelease(next)
        }
    }

    @MainThread
    private fun finishRelease(finished: GattRelease) {
        if (release !== finished) return
        release = null
        handler.removeCallbacks(finished.timeout)
        try {
            finished.gatt.close()
        } catch (e: RuntimeException) {
            Log.w(VESC_SESSION_TAG, "GATT close failed: ${e.message}")
        }
        finished.waiters.forEach { it() }
    }

    private fun cancelPendingWork() {
        cancelCccdTimeout()
        writeRetry?.let { handler.removeCallbacks(it) }
        writeRetry = null
        writeQueue.clear()
    }

    private val gattCallback = object : BluetoothGattCallback() {
        @BinderThread
        override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
            Log.d(VESC_SESSION_TAG, "onConnectionStateChange status=$status newState=$newState")
            val releasing = release
            if (releasing != null && gatt === releasing.gatt) {
                if (newState == BluetoothProfile.STATE_DISCONNECTED) handler.post { finishRelease(releasing) }
                return
            }
            if (gatt !== this@VescGattClient.gatt) {
                try { gatt.close() } catch (e: Exception) { Log.w(VESC_SESSION_TAG, "stale gatt close failed: ${e.message}") }
                return
            }
            trafficLog?.onConnectionState(newState, status)
            when (newState) {
                BluetoothProfile.STATE_CONNECTED -> {
                    linkUp = true
                    dispatchListener { listener.onTransportConnected() }
                    val requested = gatt.requestMtu(517)
                    Log.d(VESC_SESSION_TAG, "gatt requestMtu requested=$requested")
                }
                BluetoothProfile.STATE_DISCONNECTED -> dropLink(status = status, message = null)
            }
        }

        @BinderThread
        override fun onMtuChanged(gatt: BluetoothGatt, mtu: Int, status: Int) {
            if (gatt !== this@VescGattClient.gatt) return
            Log.d(VESC_SESSION_TAG, "onMtuChanged mtu=$mtu status=$status")
            writeQueue.setChunkLimit(
                if (status == BluetoothGatt.GATT_SUCCESS) mtu - 3 else VescWriteQueue.DEFAULT_CHUNK_LIMIT,
            )
            val discoveryStarted = gatt.discoverServices()
            Log.d(VESC_SESSION_TAG, "gatt discoverServices started=$discoveryStarted")
            if (!discoveryStarted) {
                dispatchListener { listener.onTransportFailure("DISCOVERY_FAILED", "Could not start service discovery") }
            }
        }

        @BinderThread
        override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
            if (gatt !== this@VescGattClient.gatt) return
            Log.d(VESC_SESSION_TAG, "onServicesDiscovered status=$status")
            dispatchListener { listener.onTransportSubscribing() }
            if (status != BluetoothGatt.GATT_SUCCESS) {
                dispatchListener { listener.onTransportFailure("DISCOVERY_FAILED", "Service discovery failed status=$status") }
                return
            }
            val service = gatt.getService(NUS_SERVICE_UUID)
            val tx = service?.getCharacteristic(NUS_TX_UUID)
            val rx = service?.getCharacteristic(NUS_RX_UUID)
            if (service == null || tx == null || rx == null) {
                dispatchListener { listener.onTransportFailure("NO_CHAR", "NUS service/characteristics not found") }
                return
            }
            txChar = tx
            val highPriority = gatt.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_HIGH)
            Log.d(VESC_SESSION_TAG, "gatt requestConnectionPriority high=$highPriority")
            val rxNotify = gatt.setCharacteristicNotification(rx, true)
            val txNotify = gatt.setCharacteristicNotification(tx, true)
            Log.d(VESC_SESSION_TAG, "gatt set notifications rx=$rxNotify tx=$txNotify")

            val rxCccd = rx.getDescriptor(CCCD_UUID)
            if (rxCccd == null) {
                dispatchListener { listener.onTransportReady() }
                return
            }
            pendingCccdWrites = 1
            if (tx.getDescriptor(CCCD_UUID) != null) pendingCccdWrites = 2
            Log.d(VESC_SESSION_TAG, "gatt cccd writes pending=$pendingCccdWrites")
            writeCccd(gatt, rxCccd)
            if (gatt !== this@VescGattClient.gatt) return

            cccdTimeout = Runnable {
                Log.w(VESC_SESSION_TAG, "CCCD ack timeout, resolving connect pending=$pendingCccdWrites")
                dispatchListener { listener.onTransportReady() }
            }
            handler.postDelayed(cccdTimeout!!, 1_000)
        }

        @BinderThread
        override fun onDescriptorWrite(gatt: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) {
            if (gatt !== this@VescGattClient.gatt) return
            if (descriptor.uuid != CCCD_UUID) return
            Log.d(VESC_SESSION_TAG, "onDescriptorWrite status=$status pendingBefore=$pendingCccdWrites")
            pendingCccdWrites--
            if (pendingCccdWrites > 0) {
                val txCccd = gatt.getService(NUS_SERVICE_UUID)
                    ?.getCharacteristic(NUS_TX_UUID)
                    ?.getDescriptor(CCCD_UUID)
                if (txCccd != null) {
                    writeCccd(gatt, txCccd)
                    return
                }
            }
            cancelCccdTimeout()
            dispatchListener { listener.onTransportReady() }
        }

        @BinderThread
        override fun onCharacteristicChanged(
            gatt: BluetoothGatt,
            characteristic: BluetoothGattCharacteristic,
            value: ByteArray,
        ) {
            handleNotification(gatt, characteristic, value)
        }

        @Deprecated("Deprecated in Java")
        @Suppress("DEPRECATION")
        @BinderThread
        override fun onCharacteristicChanged(
            gatt: BluetoothGatt,
            characteristic: BluetoothGattCharacteristic,
        ) {
            handleNotification(gatt, characteristic, characteristic.value ?: return)
        }

        private fun handleNotification(
            gatt: BluetoothGatt,
            characteristic: BluetoothGattCharacteristic,
            value: ByteArray,
        ) {
            if (gatt !== this@VescGattClient.gatt) return
            if (characteristic.uuid == NUS_RX_UUID || characteristic.uuid == NUS_TX_UUID) {
                val chunk = value.copyOf()
                dispatchListener { listener.onTransportBytes(chunk) }
            }
        }

        @BinderThread
        override fun onCharacteristicWrite(
            gatt: BluetoothGatt,
            characteristic: BluetoothGattCharacteristic,
            status: Int,
        ) {
            if (gatt !== this@VescGattClient.gatt || characteristic.uuid != NUS_TX_UUID) return
            val completed = writeQueue.completeInFlight(failed = status != BluetoothGatt.GATT_SUCCESS)
            val bytes = completed?.bytes
            if (status != BluetoothGatt.GATT_SUCCESS) {
                Log.w(VESC_SESSION_TAG, "gatt write callback failed status=$status bytes=${bytes?.size}")
            }
            drainWriteQueue()
        }
    }

    private fun drainWriteQueue() {
        val g = gatt ?: return
        val tx = txChar ?: return
        val write = writeQueue.startNext() ?: return
        val bytes = write.bytes
        writeRetry?.let { handler.removeCallbacks(it) }
        writeRetry = null
        val ok = stackCall(g) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                g.writeCharacteristic(
                    tx,
                    bytes,
                    BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT,
                ) == BluetoothStatusCodes.SUCCESS
            } else {
                @Suppress("DEPRECATION")
                run {
                    tx.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
                    tx.value = bytes
                    g.writeCharacteristic(tx)
                }
            }
        } ?: return
        if (!ok) {
            writeQueue.retryInFlight()
            Log.w(VESC_SESSION_TAG, "gatt writeCharacteristic failed bytes=${bytes.size}; retrying")
            val retry = Runnable { drainWriteQueue() }
            writeRetry = retry
            handler.postDelayed(retry, 25L)
            return
        }
        trafficLog?.onWritten(bytes)
    }

    private fun writeCccd(gatt: BluetoothGatt, descriptor: BluetoothGattDescriptor) {
        val ok = stackCall(gatt) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                gatt.writeDescriptor(descriptor, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE) ==
                    BluetoothStatusCodes.SUCCESS
            } else {
                @Suppress("DEPRECATION")
                run {
                    descriptor.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                    gatt.writeDescriptor(descriptor)
                }
            }
        } ?: return
        Log.d(VESC_SESSION_TAG, "gatt writeCccd started=$ok")
        if (!ok) {
            Log.w(
                VESC_SESSION_TAG,
                "CCCD write refused char=${descriptor.characteristic.uuid} pending=$pendingCccdWrites; notification enable was not queued",
            )
        }
    }

    private fun dropLink(status: Int?, message: String?) {
        val wasIntentional = intentionalDisconnect
        disconnect(intentional = false)
        if (wasIntentional) intentionalDisconnect = false
        dispatchListener { listener.onTransportDisconnected(intentional = wasIntentional, status = status, message = message) }
    }

    private inline fun <T> stackCall(target: BluetoothGatt, block: () -> T): T? = try {
        block()
    } catch (e: RuntimeException) {
        if (e.cause !is DeadObjectException) throw e
        Log.w(VESC_SESSION_TAG, "Bluetooth stack gone during GATT call; dropping link")
        if (target === gatt) {
            dropLink(status = null, message = "Bluetooth stack unavailable")
        }
        null
    }

    private fun cancelCccdTimeout() {
        cccdTimeout?.let { handler.removeCallbacks(it) }
        cccdTimeout = null
    }
}
