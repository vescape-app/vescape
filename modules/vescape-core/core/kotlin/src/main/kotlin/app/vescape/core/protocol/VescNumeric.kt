package app.vescape.core.protocol

/**
 * @parity /modules/vescape-core/core/swift/protocol/VescNumeric.swift
 */
object VescNumeric {
    fun uint16(bytes: ByteArray, offset: Int): Int =
        ((bytes[offset].toInt() and 0xff) shl 8) or (bytes[offset + 1].toInt() and 0xff)

    fun int16(bytes: ByteArray, offset: Int): Int =
        uint16(bytes, offset).toShort().toInt()

    fun int32(bytes: ByteArray, offset: Int): Int =
        ((bytes[offset].toInt() and 0xff) shl 24) or
            ((bytes[offset + 1].toInt() and 0xff) shl 16) or
            ((bytes[offset + 2].toInt() and 0xff) shl 8) or
            (bytes[offset + 3].toInt() and 0xff)

    fun uint32(bytes: ByteArray, offset: Int): Long = int32(bytes, offset).toLong() and 0xffffffffL

    fun float32Auto(bytes: ByteArray, offset: Int): Double {
        val raw = int32(bytes, offset)
        val eRaw = (raw ushr 23) and 0xff
        val sigI = raw and 0x7fffff
        val neg = (raw ushr 31) != 0
        if (eRaw == 0 && sigI == 0) return 0.0
        val sig = sigI / (8388608.0 * 2.0) + 0.5
        val result = sig * Math.pow(2.0, (eRaw - 126).toDouble())
        return if (neg) -result else result
    }
}
