package app.vescape.core.battery

/** @parity /modules/vescape-core/core/swift/battery/BmsDriver.swift `BmsGattProfile` */
data class BmsGattProfile(
    val serviceUuid: String,
    val writeUuid: String,
    val notifyUuid: String,
    val writeWithResponse: Boolean,
    val requestedMtu: Int,
)

/** @parity /modules/vescape-core/core/swift/battery/BmsDriver.swift `BmsReply` */
sealed interface BmsReply {
    data object RequestNext : BmsReply

    data class Cells(val voltages: List<Double>) : BmsReply
}

/** @parity /modules/vescape-core/core/swift/battery/BmsDriver.swift `BmsReader` */
interface BmsReader {
    fun nextRequest(): ByteArray
    fun receive(chunk: ByteArray): BmsReply?
}

/** @parity /modules/vescape-core/core/swift/battery/BmsDriver.swift `BmsDriver` */
interface BmsDriver {
    val typeId: String
    val label: String
    val nameHints: List<String>
    val gatt: BmsGattProfile
    val pollIntervalMs: Long
    val replyTimeoutMs: Long

    fun newReader(): BmsReader
}

/** @parity /modules/vescape-core/core/swift/battery/BmsDriver.swift `BmsDrivers` */
object BmsDrivers {
    val all: List<BmsDriver> = listOf(SsbmsDriver)

    fun byTypeId(typeId: String): BmsDriver? = all.firstOrNull { it.typeId == typeId }

    fun matchingName(name: String?): BmsDriver? {
        if (name == null) return null
        return all.firstOrNull { driver -> driver.nameHints.any { name.contains(it, ignoreCase = true) } }
    }
}
