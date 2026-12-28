package expo.modules.vescapecore.watch

import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * @parity /modules/vescape-core/ios/watch/WatchRouteStatus.swift
 */
const val WATCH_ROUTE_STATUS_PATH = "/route-status"

/**
 * @parity /modules/vescape-core/ios/watch/WatchRouteStatus.swift `watchDirectionPointChannel`
 */
const val WATCH_DIRECTION_POINT_PATH = "/direction-point"

/**
 * @parity /modules/vescape-core/ios/watch/WatchRouteStatus.swift `WatchDirectionPoint`
 */
data class WatchDirectionPoint(
    val latitude: Double,
    val longitude: Double,
    val nearTarget: Boolean = false,
)

/**
 * @parity /modules/vescape-core/ios/watch/WatchRouteStatus.swift `WatchDirectionPointCodec`
 */
object WatchDirectionPointCodec {
    private const val VERSION = 1
    private const val FLAG_NEAR_TARGET = 1
    private const val BYTES = 18

    fun encode(target: WatchDirectionPoint): ByteArray = ByteBuffer.allocate(BYTES).order(ByteOrder.LITTLE_ENDIAN)
        .put(VERSION.toByte())
        .put((if (target.nearTarget) FLAG_NEAR_TARGET else 0).toByte())
        .putDouble(target.latitude)
        .putDouble(target.longitude)
        .array()

    fun decode(bytes: ByteArray): WatchDirectionPoint? {
        if (bytes.size != BYTES || bytes[0].toInt() != VERSION) return null
        val buf = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        buf.get()
        val flags = buf.get().toInt() and 0xFF
        val latitude = buf.double
        val longitude = buf.double
        if (!latitude.isFinite() || !longitude.isFinite() || latitude !in -90.0..90.0 || longitude !in -180.0..180.0) {
            return null
        }
        return WatchDirectionPoint(latitude, longitude, nearTarget = (flags and FLAG_NEAR_TARGET) != 0)
    }
}

enum class WatchRoutePhase(val wire: Int) { IDLE(0), COMPUTING(1), READY(2), FAILED(3) }
enum class WatchRouteNotice { COMPUTING, RECEIVING, LOCATION, FAILED }

data class WatchRouteStatus(val phase: WatchRoutePhase, val routeId: Long = 0) {
    fun notice(receivedRouteId: Long?, hasPosition: Boolean): WatchRouteNotice? = when {
        phase == WatchRoutePhase.COMPUTING -> WatchRouteNotice.COMPUTING
        phase == WatchRoutePhase.FAILED -> WatchRouteNotice.FAILED
        phase != WatchRoutePhase.READY -> null
        routeId == 0L || receivedRouteId != routeId -> WatchRouteNotice.RECEIVING
        !hasPosition -> WatchRouteNotice.LOCATION
        else -> null
    }

    fun canDraw(receivedRouteId: Long?): Boolean =
        phase == WatchRoutePhase.READY && routeId != 0L && receivedRouteId == routeId
}

object WatchRouteStatusCodec {
    fun encode(status: WatchRouteStatus): ByteArray = ByteBuffer.allocate(6).order(ByteOrder.LITTLE_ENDIAN)
        .put(1).put(status.phase.wire.toByte()).putInt(status.routeId.toInt()).array()

    fun decode(bytes: ByteArray): WatchRouteStatus? {
        if (bytes.size != 6 || bytes[0].toInt() != 1) return null
        val phase = WatchRoutePhase.entries.firstOrNull { it.wire == bytes[1].toInt() } ?: return null
        return WatchRouteStatus(phase, ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).getInt(2).toLong() and 0xffffffffL)
    }

    fun routeId(bytes: ByteArray): Long {
        var hash = 2166136261L
        for (byte in bytes) hash = ((hash xor (byte.toLong() and 255)) * 16777619L) and 0xffffffffL
        return hash.takeIf { it != 0L } ?: 1L
    }
}
