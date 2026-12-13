package expo.modules.vescapecore.notification

import app.vescape.core.connection.BoardPhase

internal fun BoardPhase.displayText(): String = when (this) {
    BoardPhase.Idle -> "Board not connected"
    BoardPhase.Connecting -> "Connecting…"
    BoardPhase.Discovering -> "Discovering…"
    BoardPhase.Subscribing -> "Subscribing…"
    BoardPhase.WaitingForTelemetry -> "Waiting for telemetry…"
    BoardPhase.Connected -> "Connected"
    BoardPhase.Stale -> "Telemetry stale"
    BoardPhase.Reconnecting -> "Reconnecting…"
    BoardPhase.Rescanning -> "Searching…"
    BoardPhase.Disconnecting -> "Disconnecting…"
    BoardPhase.Error -> "Connection error"
}

internal fun BoardPhase.shortCriticalSymbol(): String = when (this) {
    BoardPhase.Idle -> "—"
    BoardPhase.Connected -> "—"
    BoardPhase.Stale -> "⚠"
    BoardPhase.Error -> "✕"
    BoardPhase.Connecting,
    BoardPhase.Discovering,
    BoardPhase.Subscribing,
    BoardPhase.WaitingForTelemetry,
    BoardPhase.Reconnecting,
    BoardPhase.Rescanning,
    BoardPhase.Disconnecting -> "…"
}
