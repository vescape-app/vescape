import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/faults/VescFaultCaptureTracker.kt `VescFaultCaptureBuffer`
public final class VescFaultCaptureBuffer {
  public static let defaultMaxSamples = 512

  private let windowMs: Int64
  private let maxSamples: Int
  private let lock = NSLock()
  private var samples: [VescFaultCaptureSample] = []

  public init(
    windowMs: Int64 = VescFaultCaptureTracker.preRollMs,
    maxSamples: Int = defaultMaxSamples
  ) {
    self.windowMs = windowMs
    self.maxSamples = maxSamples
  }

  public func record(_ sample: VescFaultCaptureSample) {
    lock.lock()
    defer { lock.unlock() }
    samples.append(sample)
    let cutoff = sample.capturedAtMs - windowMs
    if let firstKeep = samples.firstIndex(where: { $0.capturedAtMs >= cutoff }) {
      if firstKeep > 0 { samples.removeFirst(firstKeep) }
    } else {
      samples.removeAll()
    }
    if samples.count > maxSamples {
      samples.removeFirst(samples.count - maxSamples)
    }
  }

  public func record(_ telemetry: RefloatTelemetry) {
    guard !telemetry.hasFault else { return }
    record(VescFaultCaptureSample.fromTelemetry(telemetry))
  }

  public func snapshot() -> [VescFaultCaptureSample] {
    lock.lock()
    defer { lock.unlock() }
    return samples
  }

  public func clear() {
    lock.lock()
    defer { lock.unlock() }
    samples.removeAll()
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/faults/VescFaultCaptureTracker.kt `VescFaultCaptureTracker`
public final class VescFaultCaptureTracker {
  public static let preRollMs: Int64 = 5_000

  public let buffer: VescFaultCaptureBuffer
  public var recentSamples: (() -> [VescFaultCaptureSample])?

  private var collectionEnabled = true
  private let store: VescFaultCaptureStoring
  private let lock = NSLock()
  private let persist: (@escaping () -> Void) -> Void
  private let onWriteError: ((String, Error) -> Void)?

  public init(
    store: VescFaultCaptureStoring,
    windowMs: Int64 = preRollMs,
    persist: @escaping (@escaping () -> Void) -> Void = { $0() },
    onWriteError: ((String, Error) -> Void)? = nil
  ) {
    self.store = store
    self.buffer = VescFaultCaptureBuffer(windowMs: windowMs)
    self.persist = persist
    self.onWriteError = onWriteError
  }

  public func recordSample(_ sample: VescFaultCaptureSample) {
    buffer.record(sample)
  }

  public func recordTelemetry(_ telemetry: RefloatTelemetry) {
    buffer.record(telemetry)
  }

  public func clearBuffer() {
    buffer.clear()
  }

  public func capturePast(occurrenceId: String, boardId: String, openedAtMs: Int64) {
    lock.lock()
    let enabled = collectionEnabled
    lock.unlock()
    guard enabled else { return }
    let startedAtMs = openedAtMs - Self.preRollMs
    let source = recentSamples?() ?? buffer.snapshot()
    let samples = source.filter { $0.capturedAtMs >= startedAtMs && $0.capturedAtMs <= openedAtMs }
    let capture = VescFaultCapture(
      occurrenceId: occurrenceId,
      boardId: boardId,
      startedAtMs: startedAtMs,
      openedAtMs: openedAtMs,
      sampleCount: samples.count
    )
    persist { [store, onWriteError] in
      do {
        try store.saveCapture(capture, samples: samples)
      } catch {
        onWriteError?("vesc_fault_capture_write", error)
      }
    }
  }

  public func setCollectionEnabled(_ enabled: Bool) {
    lock.lock()
    collectionEnabled = enabled
    lock.unlock()
  }

  public func capture(_ occurrenceId: String) throws -> VescFaultCapture? {
    try store.getCapture(occurrenceId)
  }

  public func samples(_ occurrenceId: String) throws -> [VescFaultCaptureSample] {
    try store.getSamples(occurrenceId)
  }
}
