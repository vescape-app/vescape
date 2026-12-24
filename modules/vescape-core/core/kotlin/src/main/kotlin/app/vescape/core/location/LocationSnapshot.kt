package app.vescape.core.location

/**
 * @parity /modules/vescape-core/core/swift/location/TelemetryLocationCapture.swift `TelemetryLocationCapture`
 * @parity /modules/vescape-core/src/index.ts `LocationEvent`
 */
data class LocationSnapshot(
    val latitude: Double,
    val longitude: Double,
    val speedMps: Double?,
    val bearingDeg: Double?,
    val accuracyM: Double?,
    val altitudeM: Double?,
    val timestamp: Long,
    val precise: Boolean,
    val courseDeg: Double? = null,
    val courseSourceTimestamp: Long? = null,
) {
    /** @parity /modules/vescape-core/ios/telemetry/TelemetryPipeline.swift `map` */
    fun toMap(): Map<String, Any?> = mapOf(
        "latitude" to latitude,
        "longitude" to longitude,
        "speedMps" to speedMps,
        "bearingDeg" to bearingDeg,
        "accuracyM" to accuracyM,
        "altitudeM" to altitudeM,
        "timestamp" to timestamp,
        "precise" to precise,
        "courseDeg" to courseDeg,
        "courseSourceTimestamp" to courseSourceTimestamp,
    )
}
