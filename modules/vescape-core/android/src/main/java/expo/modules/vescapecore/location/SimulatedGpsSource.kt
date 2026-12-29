package expo.modules.vescapecore.location

/**
 * @parity /modules/vescape-core/ios/location/SimulatedGpsSource.swift `SimulatedGpsSource`
 */
internal enum class SimulatedGpsSource {
    Os,
    Replay,
    World,
}

/**
 * @parity /modules/vescape-core/ios/location/SimulatedGpsSource.swift `resolveSimulatedGpsSource`
 */
internal fun resolveSimulatedGpsSource(
    replayActive: Boolean,
    virtualBoardActive: Boolean,
    realBoardActive: Boolean,
    worldGpsActive: Boolean?,
): SimulatedGpsSource = when {
    replayActive -> SimulatedGpsSource.Replay
    realBoardActive -> SimulatedGpsSource.Os
    virtualBoardActive -> if (worldGpsActive == false) SimulatedGpsSource.Os else SimulatedGpsSource.World
    worldGpsActive == true -> SimulatedGpsSource.World
    else -> SimulatedGpsSource.Os
}

/**
 * @parity /modules/vescape-core/ios/location/SimulatedGpsSource.swift `resolveVirtualHeading`
 */
internal fun resolveVirtualHeading(
    rawHeadingDeg: Double?,
    replayActive: Boolean,
    realBoardActive: Boolean,
): Double? {
    if (replayActive || realBoardActive) return null
    return rawHeadingDeg?.takeIf { it.isFinite() }
}
