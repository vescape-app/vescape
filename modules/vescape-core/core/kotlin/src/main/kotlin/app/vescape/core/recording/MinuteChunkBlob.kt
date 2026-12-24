package app.vescape.core.recording

import java.io.ByteArrayOutputStream
import java.util.zip.DataFormatException
import java.util.zip.Deflater
import java.util.zip.Inflater

class ChunkFormatException(message: String) : Exception(message)

/**
 * @parity /modules/vescape-core/core/swift/recording/MinuteChunkBlob.swift `MinuteChunkBlob`
 */
object MinuteChunkBlob {
  const val MAX_SAMPLES = 65_536
  private const val DEFLATE_LEVEL = 6
  private const val MAX_VARINT_BYTES = 10

  fun encode(version: Int, count: Int, baseMs: Long, writeBody: ChunkBodyWriter.() -> Unit): ByteArray {
    if (count > MAX_SAMPLES) throw ChunkFormatException("too many samples: $count")
    val body = ChunkBodyWriter().apply(writeBody).toByteArray()
    val out = ByteArrayOutputStream()
    out.write(version)
    writeVarint(out, count.toLong())
    writeVarint(out, zigzag(baseMs))
    val deflater = Deflater(DEFLATE_LEVEL, true)
    try {
      deflater.setInput(body)
      deflater.finish()
      val buffer = ByteArray(8192)
      while (!deflater.finished()) out.write(buffer, 0, deflater.deflate(buffer))
    } finally {
      deflater.end()
    }
    return out.toByteArray()
  }

  fun <Sample> decode(
    blob: ByteArray,
    version: Int,
    columns: Int,
    readBody: ChunkBodyReader.(baseMs: Long) -> List<Sample>,
  ): List<Sample> {
    val header = ChunkReader(blob, 0)
    if (header.atEnd()) throw ChunkFormatException("empty blob")
    val stored = header.byte()
    if (stored != version) throw ChunkFormatException("unknown version $stored")
    val count = header.varint()
    if (count < 0 || count > MAX_SAMPLES) throw ChunkFormatException("bad sample count $count")
    val base = unzigzag(header.varint())
    val body = ChunkReader(inflate(blob, header.position, count * columns * (MAX_VARINT_BYTES + 1) + columns), 0)
    val samples = ChunkBodyReader(body, count.toInt()).readBody(base)
    if (!body.atEnd()) throw ChunkFormatException("trailing body bytes")
    return samples
  }

  private fun inflate(blob: ByteArray, offset: Int, maxBytes: Long): ByteArray {
    val inflater = Inflater(true)
    try {
      inflater.setInput(blob, offset, blob.size - offset)
      val out = ByteArrayOutputStream()
      val buffer = ByteArray(8192)
      while (!inflater.finished()) {
        val n = try { inflater.inflate(buffer) } catch (e: DataFormatException) {
          throw ChunkFormatException("corrupt deflate stream: ${e.message}")
        }
        if (n == 0 && !inflater.finished() && (inflater.needsInput() || inflater.needsDictionary())) {
          throw ChunkFormatException("truncated deflate stream")
        }
        out.write(buffer, 0, n)
        if (out.size() > maxBytes) throw ChunkFormatException("body exceeds bound")
      }
      return out.toByteArray()
    } finally {
      inflater.end()
    }
  }
}

/**
 * @parity /modules/vescape-core/core/swift/recording/MinuteChunkBlob.swift `ChunkBodyWriter`
 */
class ChunkBodyWriter internal constructor() {
  private val out = ByteArrayOutputStream()

  fun column(start: Long, values: List<Long>) {
    var previous = start
    for (v in values) { writeVarint(out, zigzag(v - previous)); previous = v }
  }

  fun nullableColumn(values: List<Long?>) {
    val bitmap = ByteArray((values.size + 7) / 8)
    values.forEachIndexed { i, v -> if (v != null) bitmap[i / 8] = (bitmap[i / 8].toInt() or (1 shl (i % 8))).toByte() }
    out.write(bitmap)
    column(0L, values.filterNotNull())
  }

  internal fun toByteArray(): ByteArray = out.toByteArray()
}

/**
 * @parity /modules/vescape-core/core/swift/recording/MinuteChunkBlob.swift `ChunkBodyReader`
 */
class ChunkBodyReader internal constructor(private val reader: ChunkReader, val count: Int) {
  fun column(start: Long): List<Long> {
    var previous = start
    return List(count) { (previous + unzigzag(reader.varint())).also { previous = it } }
  }

  fun intColumn(): List<Int> = column(0L).map(::narrow)

  fun nullableColumn(): List<Long?> {
    val bitmapStart = reader.position
    reader.skip((count + 7) / 8)
    var previous = 0L
    return List(count) { i ->
      if (reader.bytes[bitmapStart + i / 8].toInt() and (1 shl (i % 8)) == 0) null
      else (previous + unzigzag(reader.varint())).also { previous = it }
    }
  }

  fun nullableIntColumn(): List<Int?> = nullableColumn().map { it?.let(::narrow) }

  private fun narrow(value: Long): Int {
    if (value.toInt().toLong() != value) throw ChunkFormatException("value overflows 32 bits")
    return value.toInt()
  }
}

internal class ChunkReader(val bytes: ByteArray, var position: Int) {
  fun atEnd() = position >= bytes.size
  fun byte(): Int {
    if (atEnd()) throw ChunkFormatException("truncated")
    return bytes[position++].toInt() and 0xFF
  }
  fun skip(n: Int) {
    if (bytes.size - position < n) throw ChunkFormatException("truncated")
    position += n
  }
  fun varint(): Long {
    var result = 0L
    for (i in 0 until 10) {
      val b = byte()
      if (i == 9 && b > 1) throw ChunkFormatException("varint overflow")
      result = result or ((b and 0x7F).toLong() shl (7 * i))
      if (b and 0x80 == 0) return result
    }
    throw ChunkFormatException("varint overflow")
  }
}

private fun zigzag(v: Long): Long = (v shl 1) xor (v shr 63)
private fun unzigzag(v: Long): Long = (v ushr 1) xor -(v and 1)

private fun writeVarint(out: ByteArrayOutputStream, value: Long) {
  var v = value
  while (v and 0x7FL.inv() != 0L) { out.write(((v and 0x7F) or 0x80).toInt()); v = v ushr 7 }
  out.write(v.toInt())
}
