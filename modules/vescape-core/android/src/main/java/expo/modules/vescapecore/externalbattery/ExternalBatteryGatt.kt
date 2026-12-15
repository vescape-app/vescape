package expo.modules.vescapecore.externalbattery

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.content.Context
import android.os.Build
import android.os.Handler
import androidx.annotation.AnyThread
import androidx.annotation.BinderThread
import androidx.annotation.MainThread
import app.vescape.core.battery.BmsGattProfile
import app.vescape.core.battery.ExternalBatteryError
import app.vescape.core.battery.ExternalBatteryTransport
import app.vescape.core.battery.ExternalBatteryTransportListener
import java.util.UUID

private val CCCD_UUID: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")

/** @parity /modules/vescape-core/ios/externalbattery/ExternalBatteryGatt.swift */
@MainThread
@SuppressLint("MissingPermission")
internal class ExternalBatteryGatt(
    private val context: Context,
    private val handler: Handler,
    private val deviceId: String,
    private val profile: BmsGattProfile,
) : ExternalBatteryTransport {
    private var listener: ExternalBatteryTransportListener? = null
    private var gatt: BluetoothGatt? = null
    private var writeCharacteristic: BluetoothGattCharacteristic? = null

    override fun connect(listener: ExternalBatteryTransportListener) {
        disconnect()
        this.listener = listener
        val adapter = (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
        if (adapter == null || !adapter.isEnabled) return close(ExternalBatteryError.BLUETOOTH_UNAVAILABLE)
        try {
            gatt = adapter.getRemoteDevice(deviceId)
                .connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE)
        } catch (_: SecurityException) {
            return close(ExternalBatteryError.BLUETOOTH_UNAVAILABLE)
        } catch (_: IllegalArgumentException) {
            return close(ExternalBatteryError.CONNECT_FAILED)
        }
        if (gatt == null) close(ExternalBatteryError.CONNECT_FAILED)
    }

    override fun write(payload: ByteArray) {
        val target = gatt ?: return
        val characteristic = writeCharacteristic ?: return
        val writeType = if (profile.writeWithResponse) {
            BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
        } else {
            BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            target.writeCharacteristic(characteristic, payload, writeType)
            return
        }
        @Suppress("DEPRECATION")
        run {
            characteristic.writeType = writeType
            characteristic.value = payload
            target.writeCharacteristic(characteristic)
        }
    }

    override fun disconnect() {
        listener = null
        writeCharacteristic = null
        val target = gatt ?: return
        gatt = null
        try {
            target.disconnect()
            target.close()
        } catch (_: SecurityException) {
            return
        }
    }

    private fun close(error: ExternalBatteryError) {
        val closing = listener
        disconnect()
        closing?.onTransportClosed(error)
    }

    private fun subscribe(target: BluetoothGatt) {
        val service = target.getService(UUID.fromString(profile.serviceUuid))
        val notify = service?.getCharacteristic(UUID.fromString(profile.notifyUuid))
        val descriptor = notify?.getDescriptor(CCCD_UUID)
        writeCharacteristic = service?.getCharacteristic(UUID.fromString(profile.writeUuid))
        if (notify == null || descriptor == null || writeCharacteristic == null) {
            return close(ExternalBatteryError.PROFILE_MISSING)
        }
        target.setCharacteristicNotification(notify, true)
        val value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
        val accepted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            target.writeDescriptor(descriptor, value) == BluetoothStatusCodes.SUCCESS
        } else {
            @Suppress("DEPRECATION")
            run {
                descriptor.value = value
                target.writeDescriptor(descriptor)
            }
        }
        if (!accepted) close(ExternalBatteryError.CONNECT_FAILED)
    }

    @AnyThread
    private fun onCurrent(target: BluetoothGatt, block: () -> Unit) {
        handler.post { if (target === gatt) block() }
    }

    private val callback = object : BluetoothGattCallback() {
        @BinderThread
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) = onCurrent(g) {
            when {
                newState != BluetoothProfile.STATE_CONNECTED -> close(
                    if (writeCharacteristic == null) ExternalBatteryError.CONNECT_FAILED else ExternalBatteryError.DISCONNECTED,
                )
                !g.requestMtu(profile.requestedMtu) -> discover(g)
            }
        }

        @BinderThread
        override fun onMtuChanged(g: BluetoothGatt, mtu: Int, status: Int) = onCurrent(g) { discover(g) }

        @BinderThread
        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) = onCurrent(g) {
            if (status == BluetoothGatt.GATT_SUCCESS) subscribe(g) else close(ExternalBatteryError.CONNECT_FAILED)
        }

        @BinderThread
        override fun onDescriptorWrite(g: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) =
            onCurrent(g) {
                if (status == BluetoothGatt.GATT_SUCCESS) {
                    listener?.onTransportReady()
                } else {
                    close(ExternalBatteryError.CONNECT_FAILED)
                }
            }

        @Suppress("DEPRECATION")
        @BinderThread
        override fun onCharacteristicChanged(g: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
            deliver(g, characteristic.value?.copyOf() ?: return)
        }

        @BinderThread
        override fun onCharacteristicChanged(
            g: BluetoothGatt,
            characteristic: BluetoothGattCharacteristic,
            value: ByteArray,
        ) = deliver(g, value)
    }

    private fun discover(target: BluetoothGatt) {
        if (writeCharacteristic == null && !target.discoverServices()) close(ExternalBatteryError.CONNECT_FAILED)
    }

    @AnyThread
    private fun deliver(target: BluetoothGatt, value: ByteArray) =
        onCurrent(target) { listener?.onTransportBytes(value) }
}
