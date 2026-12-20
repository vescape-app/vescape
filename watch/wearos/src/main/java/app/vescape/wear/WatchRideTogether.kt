package app.vescape.wear

import androidx.compose.runtime.mutableStateOf
import expo.modules.vescapecore.telemetry.TelemetryLevel
import expo.modules.vescapecore.telemetry.UnitPresentation
import expo.modules.vescapecore.watch.RideTogetherFrame
import expo.modules.vescapecore.watch.RideTogetherFrameRider

/**
 * @parity /modules/vescape-core/ios/watch/WatchRideTogether.swift `WatchRideTogether`
 */
internal data class WatchRideTogether(
    val courseDeg: Double,
    val spanM: Double,
    val riders: List<RideTogetherFrameRider>,
) {
    companion object {
        /**
         * @parity /modules/vescape-core/ios/watch/WatchRideTogether.swift `accepting`
         */
        fun accepting(frame: RideTogetherFrame, previous: WatchRideTogether?) = WatchRideTogether(
            courseDeg = frame.courseDeg ?: previous?.courseDeg ?: 0.0,
            spanM = frame.spanM,
            riders = frame.riders,
        )
    }

    fun bearingDeg(rider: RideTogetherFrameRider): Double =
        relativeBearingDeg(rider.eastM, rider.northM, courseDeg)

    /**
     * @parity /modules/vescape-core/ios/watch/WatchRideTogether.swift `roster`
     */
    fun roster(): List<WatchRideTogetherRow> =
        riders.sortedWith(compareBy({ it.distanceM }, { it.id })).map { rider ->
            WatchRideTogetherRow(
                rider = rider,
                name = rider.name.takeCodePoints(GROUP_ROW_NAME_CHARS),
                bearingDeg = bearingDeg(rider),
                status = rideTogetherStatus(rider),
            )
        }
}

/**
 * @parity /modules/vescape-core/ios/watch/WatchRideTogether.swift `WatchRideTogetherRow`
 */
internal data class WatchRideTogetherRow(
    val rider: RideTogetherFrameRider,
    val name: String,
    val bearingDeg: Double,
    val status: WatchRideTogetherStatus,
)

/**
 * @parity /modules/vescape-core/ios/watch/WatchRideTogether.swift `WatchRideTogetherStatus`
 */
internal sealed interface WatchRideTogetherStatus {
    data object Stale : WatchRideTogetherStatus

    data class Hot(val level: TelemetryLevel) : WatchRideTogetherStatus

    data class Battery(val percent: Int, val level: TelemetryLevel) : WatchRideTogetherStatus

    data object NoBoard : WatchRideTogetherStatus
}

/**
 * @parity /modules/vescape-core/ios/watch/WatchRideTogether.swift `rideTogetherStatus`
 */
internal fun rideTogetherStatus(rider: RideTogetherFrameRider): WatchRideTogetherStatus {
    val battery = rider.batteryPercent
    return when {
        rider.stale -> WatchRideTogetherStatus.Stale
        rider.heatLevel != TelemetryLevel.NORMAL -> WatchRideTogetherStatus.Hot(rider.heatLevel)
        battery == null -> WatchRideTogetherStatus.NoBoard
        else -> WatchRideTogetherStatus.Battery(battery, rider.batteryLevel)
    }
}

/**
 * @parity /modules/vescape-core/ios/watch/WatchRideTogether.swift `rideTogetherLabelFlag`
 */
internal fun rideTogetherLabelFlag(rider: RideTogetherFrameRider): WatchRideTogetherStatus? =
    when (val status = rideTogetherStatus(rider)) {
        is WatchRideTogetherStatus.Hot -> status
        is WatchRideTogetherStatus.Battery -> status.takeIf { it.level != TelemetryLevel.NORMAL }
        else -> null
    }

private fun String.takeCodePoints(count: Int): String =
    substring(0, offsetByCodePoints(0, minOf(count, codePointCount(0, length))))

/**
 * @parity /modules/vescape-core/ios/watch/WatchRideTogether.swift `GROUP_ROW_NAME_CHARS`
 */
private const val GROUP_ROW_NAME_CHARS = 5

/**
 * @parity /watch/watchos/PhoneLink.swift `rideTogether`
 */
internal object RideTogetherState {
    val group = mutableStateOf<WatchRideTogether?>(null)
}

/**
 * @parity /modules/vescape-core/ios/watch/WatchRideTogether.swift `timeoutMs`
 */
internal const val RIDE_TOGETHER_TIMEOUT_MS = 3_500L

/**
 * @parity /modules/vescape-core/ios/watch/WatchRideTogether.swift `rideTogetherDistanceLabel`
 */
internal fun rideTogetherDistanceLabel(distanceM: Double, distanceUnit: String): String =
    UnitPresentation.distance(distanceM, distanceUnit).replace(" ", "")
