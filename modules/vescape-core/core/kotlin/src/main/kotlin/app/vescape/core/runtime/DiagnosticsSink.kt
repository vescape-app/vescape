package app.vescape.core.runtime

/** @parity /modules/vescape-core/core/swift/runtime/DiagnosticsSink.swift */
fun interface DiagnosticsSink {
    fun record(eventName: String, properties: Map<String, Any?>)
}
