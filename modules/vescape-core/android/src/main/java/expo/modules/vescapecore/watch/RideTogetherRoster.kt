package expo.modules.vescapecore.watch

/**
 * @parity /src/modules/ride-together/lib/roster.ts `RIDER_STALE_AFTER_MS`
 * @parity /modules/vescape-core/ios/watch/RideTogetherRoster.swift `RIDE_TOGETHER_STALE_AFTER_MS`
 */
internal const val RIDE_TOGETHER_STALE_AFTER_MS = 5_000L

/**
 * @parity /src/modules/ride-together/lib/riderColor.ts `RIDER_HUES`
 * @parity /modules/vescape-core/ios/watch/RideTogetherRoster.swift `RIDE_TOGETHER_RIDER_COLORS`
 */
internal val RIDE_TOGETHER_RIDER_COLORS = intArrayOf(
    0xFF06B6D4.toInt(),
    0xFF22C55E.toInt(),
    0xFFF59E0B.toInt(),
    0xFFC084FC.toInt(),
    0xFF38BDF8.toInt(),
)

/**
 * @parity /src/modules/ride-together/lib/riderColor.ts `riderPaletteIndex`
 * @parity /modules/vescape-core/ios/watch/RideTogetherRoster.swift `rideTogetherRiderPaletteIndex`
 */
internal fun rideTogetherRiderPaletteIndex(id: String): Int {
    var hash = FNV_OFFSET_BASIS
    for (byte in id.toByteArray(Charsets.UTF_8)) {
        hash = (hash xor (byte.toInt() and 0xFF)) * FNV_PRIME
    }
    return (hash.toUInt() % RIDE_TOGETHER_RIDER_COLORS.size.toUInt()).toInt()
}

internal fun rideTogetherRiderColor(id: String): Int = RIDE_TOGETHER_RIDER_COLORS[rideTogetherRiderPaletteIndex(id)]

private const val FNV_OFFSET_BASIS = 0x811C9DC5.toInt()
private const val FNV_PRIME = 0x01000193

/**
 * @parity /modules/vescape-core/ios/watch/RideTogetherRoster.swift `RideTogetherRosterRider`
 */
internal data class RideTogetherRosterRider(
    val id: String,
    val name: String,
    val position: GeoPoint?,
    val stale: Boolean,
    val away: Boolean,
    val lastSeenMs: Long,
    val soc: Double? = null,
    val motorTempC: Double? = null,
    val ctrlTempC: Double? = null,
)

/**
 * @parity /modules/vescape-core/ios/watch/RideTogetherRoster.swift `RideTogetherRoster`
 */
internal data class RideTogetherRoster(
    val ownRiderId: String?,
    val riders: List<RideTogetherRosterRider>,
)
