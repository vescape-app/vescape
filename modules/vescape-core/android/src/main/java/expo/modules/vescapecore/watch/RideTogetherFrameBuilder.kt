package expo.modules.vescapecore.watch

import expo.modules.vescapecore.telemetry.TelemetryThresholds
import kotlin.math.roundToInt

/**
 * @parity /modules/vescape-core/ios/watch/RideTogetherFrameBuilder.swift `RIDE_TOGETHER_DEFAULT_SPAN_M`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchMapTile.kt `WatchMapSpan`
 */
internal const val RIDE_TOGETHER_DEFAULT_SPAN_M = 600.0

/**
 * @parity /modules/vescape-core/ios/watch/RideTogetherFrameBuilder.swift `RIDE_TOGETHER_NEARBY_RIDER_LIMIT`
 */
internal const val RIDE_TOGETHER_NEARBY_RIDER_LIMIT = 10

/**
 * @parity /src/modules/ride-together/lib/roster.ts `NEARBY_RIDER_MAX_DISTANCE_M`
 * @parity /modules/vescape-core/ios/watch/RideTogetherFrameBuilder.swift `RIDE_TOGETHER_NEARBY_MAX_DISTANCE_M`
 */
internal const val RIDE_TOGETHER_NEARBY_MAX_DISTANCE_M = 50_000.0

/**
 * @parity /src/modules/ride-together/lib/roster.ts `NEARBY_RIDER_BAND_M`
 * @parity /modules/vescape-core/ios/watch/RideTogetherFrameBuilder.swift `RIDE_TOGETHER_NEARBY_BAND_M`
 */
internal const val RIDE_TOGETHER_NEARBY_BAND_M = 250.0

/**
 * @parity /modules/vescape-core/ios/watch/RideTogetherFrameBuilder.swift `RideTogetherFrameBuilder`
 */
internal object RideTogetherFrameBuilder {
    fun build(
        roster: RideTogetherRoster,
        own: GeoPoint?,
        courseDeg: Double?,
        spanM: Double?,
        nowMs: Long,
    ): RideTogetherFrame {
        val riders = if (own == null) emptyList() else place(roster, own, nowMs)
        return RideTogetherFrame(
            courseDeg = courseDeg,
            spanM = spanM?.takeIf { it.isFinite() && it > 0.0 } ?: RIDE_TOGETHER_DEFAULT_SPAN_M,
            riders = riders,
        )
    }

    private fun place(roster: RideTogetherRoster, own: GeoPoint, nowMs: Long): List<RideTogetherFrameRider> =
        roster.riders
            .filter { it.id != roster.ownRiderId }
            .mapNotNull { rider ->
                val (east, north) = rider.position?.let { offsetMeters(own, it) } ?: return@mapNotNull null
                RideTogetherFrameRider(
                    id = rider.id,
                    name = rider.name,
                    colorArgb = rideTogetherRiderColor(rider.id),
                    eastM = east,
                    northM = north,
                    stale = rider.stale || rider.away || nowMs - rider.lastSeenMs >= RIDE_TOGETHER_STALE_AFTER_MS,
                    batteryPercent = rider.soc?.takeIf { it.isFinite() }?.let { (it.coerceIn(0.0, 1.0) * 100).roundToInt() },
                    batteryLevel = TelemetryThresholds.batteryLevel(rider.soc),
                    heatLevel = TelemetryThresholds.heatLevel(rider.motorTempC, rider.ctrlTempC),
                )
            }
            .let(::nearbyOrder)

    /**
     * @parity /src/modules/ride-together/lib/roster.ts `publicRiderRoster`
     * @parity /src/modules/ride-together/lib/roster.ts `nearbyRiderRows`
     * @parity /modules/vescape-core/ios/watch/RideTogetherFrameBuilder.swift `nearbyOrder`
     */
    private fun nearbyOrder(placed: List<RideTogetherFrameRider>): List<RideTogetherFrameRider> =
        placed
            .filter { it.distanceM <= RIDE_TOGETHER_NEARBY_MAX_DISTANCE_M }
            .sortedBy { it.distanceM }
            .take(RIDE_TOGETHER_NEARBY_RIDER_LIMIT)
            .sortedWith(compareBy<RideTogetherFrameRider> { kotlin.math.floor(it.distanceM / RIDE_TOGETHER_NEARBY_BAND_M) }.thenBy { it.id })
}
