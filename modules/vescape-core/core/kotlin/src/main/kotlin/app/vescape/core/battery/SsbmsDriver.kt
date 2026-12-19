package app.vescape.core.battery

import app.vescape.core.protocol.crc16

private const val DEVICE_ADDRESS = 0x16
private const val READ_FUNCTION = 0x03
private const val CELL_COUNT_REGISTER = 0x0200
private const val CELL_VOLTAGE_REGISTER = 0x0020
private const val MAX_CELLS = 32
private const val HEADER_BYTES = 5
private const val CRC_BYTES = 2

/** @parity /modules/vescape-core/core/swift/battery/SsbmsDriver.swift */
object SsbmsDriver : BmsDriver {
    override val typeId = "ssbms"
    override val label = "SSBMS"
    override val nameHints = listOf("SSBMS")
    override val gatt = BmsGattProfile(
        serviceUuid = "00002760-08c2-11e1-9073-0e8ac72e1001",
        writeUuid = "00002760-08c2-11e1-9073-0e8ac72e0001",
        notifyUuid = "00002760-08c2-11e1-9073-0e8ac72e0002",
        writeWithResponse = false,
        requestedMtu = 185,
    )
    override val pollIntervalMs = 1_000L
    override val replyTimeoutMs = 1_500L

    override fun newReader(): BmsReader = SsbmsReader()
}

/** @parity /modules/vescape-core/core/swift/battery/SsbmsDriver.swift `SsbmsReader` */
private class SsbmsReader : BmsReader {
    private data class Read(val register: Int, val count: Int) {
        val dataBytes = count * 2
        val replyBytes = HEADER_BYTES + dataBytes + CRC_BYTES
        val replyHeader = byteArrayOf(
            DEVICE_ADDRESS.toByte(),
            READ_FUNCTION.toByte(),
            (register shr 8).toByte(),
            register.toByte(),
            dataBytes.toByte(),
        )

        fun request(): ByteArray {
            val body = byteArrayOf(
                DEVICE_ADDRESS.toByte(),
                READ_FUNCTION.toByte(),
                (register shr 8).toByte(),
                register.toByte(),
                (count shr 8).toByte(),
                count.toByte(),
            )
            val crc = crc16(body)
            return body + byteArrayOf(crc.toByte(), (crc shr 8).toByte())
        }
    }

    private var cellCount: Int? = null
    private var pending: Read? = null
    private var buffer = ByteArray(0)

    override fun nextRequest(): ByteArray {
        val read = cellCount?.let { Read(CELL_VOLTAGE_REGISTER, it) } ?: Read(CELL_COUNT_REGISTER, 1)
        pending = read
        buffer = ByteArray(0)
        return read.request()
    }

    override fun receive(chunk: ByteArray): BmsReply? {
        val read = pending ?: return null
        buffer += chunk
        val values = takeReply(read) ?: return null
        if (read.register == CELL_VOLTAGE_REGISTER) {
            pending = null
            return BmsReply.Cells(values.map { it / 1000.0 })
        }
        val count = values.single()
        if (count !in 1..MAX_CELLS) return null
        pending = null
        cellCount = count
        return BmsReply.RequestNext
    }

    private fun takeReply(read: Read): List<Int>? {
        while (buffer.isNotEmpty()) {
            val known = minOf(buffer.size, read.replyHeader.size)
            val aligned = (0 until known).all { buffer[it] == read.replyHeader[it] }
            if (aligned && buffer.size < read.replyBytes) return null
            if (aligned) {
                val crcAt = read.replyBytes - CRC_BYTES
                val crc = byteAt(crcAt) or (byteAt(crcAt + 1) shl 8)
                if (crc16(buffer.copyOf(crcAt)) == crc) {
                    val values = List(read.count) { index ->
                        val at = HEADER_BYTES + index * 2
                        (byteAt(at) shl 8) or byteAt(at + 1)
                    }
                    buffer = buffer.copyOfRange(read.replyBytes, buffer.size)
                    return values
                }
            }
            buffer = buffer.copyOfRange(1, buffer.size)
        }
        return null
    }

    private fun byteAt(index: Int): Int = buffer[index].toInt() and 0xff
}
