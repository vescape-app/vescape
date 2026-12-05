package app.vescape.core.connection

// @parity /modules/vescape-core/core/swift/connection/BoardPhase.swift `BoardPhase`
// @parity /modules/vescape-core/src/index.ts `SessionStatus`
// @platform-diff Android also exposes Disconnecting for its foreground-service teardown window; iOS
// documents that as an accepted wire difference on its enum.
enum class BoardPhase(val wireValue: String) {
    Idle("idle"),
    Connecting("connecting"),
    Discovering("discovering"),
    Subscribing("subscribing"),
    WaitingForTelemetry("waiting_for_telemetry"),
    Connected("connected"),
    Stale("stale"),
    Reconnecting("reconnecting"),
    Rescanning("rescanning"),
    Disconnecting("disconnecting"),
    Error("error"),
}
