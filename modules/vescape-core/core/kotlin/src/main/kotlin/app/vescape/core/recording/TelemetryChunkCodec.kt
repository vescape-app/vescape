package app.vescape.core.recording

/**
 * @parity /modules/vescape-core/core/swift/recording/TelemetryChunkCodec.swift `TelemetrySample`
 */
data class TelemetrySample(
  val capturedAtMs: Long,
  val elapsedRealtimeMs: Long,
  val canId: Int?,
  val flags: Int,
  val values: List<Long?>,
)

/**
 * @parity /modules/vescape-core/core/swift/recording/TelemetryChunkCodec.swift `TELEMETRY_FLAG_KEYFRAME`
 */
const val TELEMETRY_FLAG_KEYFRAME = 1

/**
 * @parity /modules/vescape-core/core/swift/recording/TelemetryChunkCodec.swift `TELEMETRY_CHUNK_VALUE_COLUMNS`
 */
const val TELEMETRY_CHUNK_VALUE_COLUMNS = 17

/**
 * @parity /modules/vescape-core/core/swift/recording/TelemetryChunkCodec.swift `reconstructTelemetryValues`
 */
fun reconstructTelemetryValues(values: Array<Long?>, flags: Int, changedMask1: Int, row: Array<Long?>) {
  val keyframe = flags and TELEMETRY_FLAG_KEYFRAME != 0
  if (keyframe) values.fill(null)
  for (i in values.indices) if (keyframe || changedMask1 and (1 shl i) != 0) values[i] = row[i]
}

/**
 * @parity /modules/vescape-core/core/swift/recording/TelemetryChunkCodec.swift `TelemetryChunkCodec`
 */
object TelemetryChunkCodec {
  const val VERSION = 1
  private const val COLUMNS = 4 + TELEMETRY_CHUNK_VALUE_COLUMNS

  private val VALUE_IS_LONG = BooleanArray(TELEMETRY_CHUNK_VALUE_COLUMNS) { it == 14 }

  fun encode(samples: List<TelemetrySample>): ByteArray {
    val base = samples.firstOrNull()?.capturedAtMs ?: 0L
    return MinuteChunkBlob.encode(VERSION, samples.size, base) {
      column(base, samples.map { it.capturedAtMs })
      column(0L, samples.map { it.elapsedRealtimeMs })
      column(0L, samples.map { it.flags.toLong() })
      nullableColumn(samples.map { it.canId?.toLong() })
      for (column in 0 until TELEMETRY_CHUNK_VALUE_COLUMNS) {
        val values = samples.map {
          require(it.values.size == TELEMETRY_CHUNK_VALUE_COLUMNS) { "sample needs $TELEMETRY_CHUNK_VALUE_COLUMNS values" }
          it.values[column]
        }
        if (!VALUE_IS_LONG[column]) values.forEach { v ->
          if (v != null && v.toInt().toLong() != v) throw ChunkFormatException("column $column overflows 32 bits")
        }
        nullableColumn(values)
      }
    }
  }

  fun decode(blob: ByteArray): List<TelemetrySample> = MinuteChunkBlob.decode(blob, VERSION, COLUMNS) { baseMs ->
    val captured = column(baseMs)
    val elapsed = column(0L)
    val flags = intColumn()
    val canIds = nullableIntColumn()
    val columns = (0 until TELEMETRY_CHUNK_VALUE_COLUMNS).map { column ->
      if (VALUE_IS_LONG[column]) nullableColumn() else nullableIntColumn().map { it?.toLong() }
    }
    List(count) { i ->
      TelemetrySample(captured[i], elapsed[i], canIds[i], flags[i], columns.map { it[i] })
    }
  }
}
