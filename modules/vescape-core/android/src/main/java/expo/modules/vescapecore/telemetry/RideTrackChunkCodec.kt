package expo.modules.vescapecore.telemetry

/**
 * @parity /modules/vescape-core/ios/telemetry/RideTrackChunkCodec.swift `RideTrackFix`
 */
internal data class RideTrackFix(
  val fixAtMs: Long,
  val latitudeE7: Int,
  val longitudeE7: Int,
  val accuracyCm: Int?,
  val gpsSpeedCentiMps: Int?,
  val bearingCentiDeg: Int?,
  val altitudeCm: Int?,
)

/**
 * @parity /modules/vescape-core/ios/telemetry/RideTrackChunkCodec.swift `RideTrackChunkCodec`
 */
internal object RideTrackChunkCodec {
  const val VERSION = 1
  private const val COLUMNS = 7

  fun encode(fixes: List<RideTrackFix>): ByteArray {
    val base = fixes.firstOrNull()?.fixAtMs ?: 0L
    return MinuteChunkBlob.encode(VERSION, fixes.size, base) {
      column(base, fixes.map { it.fixAtMs })
      column(0L, fixes.map { it.latitudeE7.toLong() })
      column(0L, fixes.map { it.longitudeE7.toLong() })
      nullableColumn(fixes.map { it.accuracyCm?.toLong() })
      nullableColumn(fixes.map { it.gpsSpeedCentiMps?.toLong() })
      nullableColumn(fixes.map { it.bearingCentiDeg?.toLong() })
      nullableColumn(fixes.map { it.altitudeCm?.toLong() })
    }
  }

  fun decode(blob: ByteArray): List<RideTrackFix> = MinuteChunkBlob.decode(blob, VERSION, COLUMNS) { baseMs ->
    val fixAt = column(baseMs)
    val latitude = intColumn()
    val longitude = intColumn()
    val accuracy = nullableIntColumn()
    val speed = nullableIntColumn()
    val bearing = nullableIntColumn()
    val altitude = nullableIntColumn()
    List(count) { i ->
      RideTrackFix(fixAt[i], latitude[i], longitude[i], accuracy[i], speed[i], bearing[i], altitude[i])
    }
  }
}
