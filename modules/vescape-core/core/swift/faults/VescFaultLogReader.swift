import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/faults/VescFaultLogReader.kt
@MainActor
public final class VescFaultLogReader {
  public static let idleBoundaryMs: Int64 = 500
  public static let hardBoundMs: Int64 = 4_000
  public static let tickMs: Int64 = 100

  public let onSuccess: (String) -> Void
  public let onError: (String, String) -> Void
  private let startedAtMs: Int64
  private var bytes: [UInt8] = []
  private var lastChunkAtMs: Int64?
  private var finished = false

  public init(
    startedAtMs: Int64,
    onSuccess: @escaping (String) -> Void,
    onError: @escaping (String, String) -> Void
  ) {
    self.startedAtMs = startedAtMs
    self.onSuccess = onSuccess
    self.onError = onError
  }

  public func onPrintChunk(_ chunk: [UInt8], atMs: Int64) {
    guard !finished, !chunk.isEmpty else { return }
    bytes.append(contentsOf: chunk)
    lastChunkAtMs = atMs
  }

  public func poll(_ nowMs: Int64) -> Bool {
    if finished { return true }
    if let lastChunkAtMs, nowMs - lastChunkAtMs >= Self.idleBoundaryMs {
      finished = true
      onSuccess(String(decoding: bytes, as: UTF8.self))
      return true
    }
    guard nowMs - startedAtMs >= Self.hardBoundMs else { return false }
    finished = true
    onError("VESC_FAULT_LOG_TIMEOUT", "Controller fault log did not finish")
    return true
  }

  public func cancel() {
    guard !finished else { return }
    finished = true
    onError("VESC_FAULT_LOG_DISCONNECTED", "Board disconnected while reading controller fault log")
  }
}
