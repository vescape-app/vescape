package app.vescape.core.battery

import app.vescape.core.protocol.crc16
import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** @parity /modules/vescape-core/core/swift/battery/SsbmsDriverTests.swift */
class SsbmsDriverTest {
    private val contract = JSONObject(File("../../shared/ssbms-protocol-contract.json").readText())

    @Test
    fun `decodes the shared contract`() {
        for (case in contract.getJSONArray("cases").objects()) {
            val name = case.getString("name")
            val reader = SsbmsDriver.newReader()

            assertEquals(name, contract.getString("countRequest"), reader.nextRequest().hex())
            assertEquals(name, BmsReply.RequestNext, reader.receive(case.getString("countReply").bytes()))
            assertEquals(name, case.getString("request"), reader.nextRequest().hex())

            val replies = case.getJSONArray("notifications").strings().mapNotNull { reader.receive(it.bytes()) }
            val expected = case.optJSONArray("voltages")
                ?.let { voltages -> listOf(BmsReply.Cells(List(voltages.length()) { voltages.getDouble(it) })) }
                ?: emptyList()
            assertEquals(name, expected, replies)
        }
    }

    @Test
    fun `rejects cell counts outside the supported range`() {
        for (reply in contract.getJSONArray("rejectedCountReplies").strings()) {
            val reader = SsbmsDriver.newReader()
            reader.nextRequest()
            assertNull(reply, reader.receive(reply.bytes()))
            assertEquals(contract.getString("countRequest"), reader.nextRequest().hex())
        }
    }

    @Test
    fun `sends only sealed read requests for every supported cell count`() {
        for (count in 1..32) {
            val reader = SsbmsDriver.newReader()
            val requests = mutableListOf(reader.nextRequest())
            reader.receive(countReply(count))
            requests += reader.nextRequest()
            for (request in requests) {
                assertEquals(8, request.size)
                assertEquals("1603", request.copyOf(2).hex())
                val crc = crc16(request.copyOf(6))
                assertEquals(crc, (request[6].toInt() and 0xff) or ((request[7].toInt() and 0xff) shl 8))
            }
        }
    }

    @Test
    fun `matches advertised names without case`() {
        assertEquals("ssbms", BmsDrivers.matchingName("My ssbms 20S")?.typeId)
        assertNull(BmsDrivers.matchingName("XJBMS"))
        assertNull(BmsDrivers.matchingName(null))
    }

    private fun countReply(count: Int): ByteArray {
        val body = "1603020002".bytes() + byteArrayOf(0, count.toByte())
        val crc = crc16(body)
        return body + byteArrayOf(crc.toByte(), (crc shr 8).toByte())
    }

    private fun JSONArray.strings() = List(length()) { getString(it) }
    private fun JSONArray.objects() = List(length()) { getJSONObject(it) }
    private fun String.bytes() = chunked(2).map { it.toInt(16).toByte() }.toByteArray()
    private fun ByteArray.hex() = joinToString("") { "%02x".format(it) }
}
