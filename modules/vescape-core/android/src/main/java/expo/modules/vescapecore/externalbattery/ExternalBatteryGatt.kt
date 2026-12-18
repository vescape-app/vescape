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
import app.vescape.core.battery.ExternalBatteryLog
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
    private val log: ExternalBatteryLog,
) : ExternalBatteryTransport {
    private var listener: ExternalBatteryTransportListener? = null
    private var gatt: BluetoothGatt? = null
    private var writeCharacteristic: BluetoothGattCharacteristic? = null

    override fun connect(listener: ExternalBatteryTransportListener) {
        disconnect()
        this.listener = listener
        val adapter = (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
        if (adapter == null || !adapter.isEnabled) return close(ExternalBatteryError.BLUETOOTH_UNAVAILABLE)
        guarded("connect") {
            gatt = adapter.getRemoteDevice(deviceId)
                .connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE)
            if (gatt == null) close(ExternalBatteryError.CONNECT_FAILED)
        }
    }

    override fun write(payload: ByteArray) = guarded("write") {
        val target = gatt ?: return@guarded
        val characteristic = writeCharacteristic ?: return@guarded
        val writeType = if (profile.writeWithResponse) {
            BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
        } else {
            BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val result = target.writeCharacteristic(characteristic, payload, writeType)
            if (result != BluetoothStatusCodes.SUCCESS) logGatt("write", "refused with code $result")
            return@guarded
        }
        @Suppress("DEPRECATION")
        run {
            characteristic.writeType = writeType
            characteristic.value = payload
            if (!target.writeCharacteristic(characteristic)) logGatt("write", "refused")
        }
    }

    override fun readRssi() = guarded("rssi") {
        gatt?.readRemoteRssi()
    }

    override fun disconnect() {
        listener = null
        writeCharacteristic = null
        val target = gatt ?: return
        gatt = null
        // intentional-suppression: a dead Bluetooth stack may throw here; close() must still run to free the slot.
        runCatching { target.disconnect() }
        runCatching { target.close() }
    }

    private fun guarded(step: String, block: () -> Unit) {
        try {
            block()
        } catch (error: SecurityException) {
            logGatt(step, error.toString())
            close(ExternalBatteryError.BLUETOOTH_UNAVAILABLE)
        } catch (error: RuntimeException) {
            logGatt(step, error.toString())
            close(ExternalBatteryError.CONNECT_FAILED)
        }
    }

    private fun logGatt(step: String, message: String, properties: Map<String, Any?> = emptyMap()) {
        log.record(
            "external_battery_gatt",
            properties + mapOf("ble_id" to deviceId, "phase" to step, "message" to message),
        )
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
        if (!target.setCharacteristicNotification(notify, true)) logGatt("subscribe", "local notifications refused")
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
        if (accepted) return
        logGatt("subscribe", "descriptor write refused")
        close(ExternalBatteryError.CONNECT_FAILED)
    }

    @AnyThread
    private fun onCurrent(target: BluetoothGatt, block: () -> Unit) {
        handler.post { if (target === gatt) guarded("callback", block) }
    }

    private val callback = object : BluetoothGattCallback() {
        @BinderThread
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) = onCurrent(g) {
            logGatt(
                "connection",
                if (newState == BluetoothProfile.STATE_CONNECTED) "connected" else "disconnected",
                mapOf("gatt_status" to status, "bond_state" to g.device.bondState),
            )
            when {
                newState != BluetoothProfile.STATE_CONNECTED -> close(
                    if (writeCharacteristic == null) ExternalBatteryError.CONNECT_FAILED else ExternalBatteryError.DISCONNECTED,
                )
                !g.requestMtu(profile.requestedMtu) -> discover(g)
            }
        }

        @BinderThread
        override fun onMtuChanged(g: BluetoothGatt, mtu: Int, status: Int) = onCurrent(g) {
            logGatt("mtu", mtu.toString(), mapOf("gatt_status" to status))
            discover(g)
        }

        @BinderThread
        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) = onCurrent(g) {
            logGatt("services", describeServices(g), mapOf("gatt_status" to status))
            if (status == BluetoothGatt.GATT_SUCCESS) subscribe(g) else close(ExternalBatteryError.CONNECT_FAILED)
        }

        @BinderThread
        override fun onDescriptorWrite(g: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) =
            onCurrent(g) {
                logGatt("subscribed", "descriptor written", mapOf("gatt_status" to status))
                if (status == BluetoothGatt.GATT_SUCCESS) {
                    listener?.onTransportReady()
                } else {
                    close(ExternalBatteryError.CONNECT_FAILED)
                }
            }

        @BinderThread
        override fun onCharacteristicWrite(
            g: BluetoothGatt,
            characteristic: BluetoothGattCharacteristic,
            status: Int,
        ) = onCurrent(g) {
            if (status != BluetoothGatt.GATT_SUCCESS) logGatt("write", "failed", mapOf("gatt_status" to status))
        }

        @BinderThread
        override fun onReadRemoteRssi(g: BluetoothGatt, rssi: Int, status: Int) = onCurrent(g) {
            if (status == BluetoothGatt.GATT_SUCCESS) listener?.onTransportRssi(rssi)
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
        if (writeCharacteristic != null || target.discoverServices()) return
        logGatt("services", "discovery refused")
        close(ExternalBatteryError.CONNECT_FAILED)
    }

    private fun describeServices(target: BluetoothGatt): String = target.services.joinToString("; ") { service ->
        service.characteristics.joinToString(" ", prefix = "${service.uuid}: ") { "${it.uuid}/${it.properties}" }
    }

    @AnyThread
    private fun deliver(target: BluetoothGatt, value: ByteArray) =
        onCurrent(target) { listener?.onTransportBytes(value) }
}
