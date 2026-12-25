#if DEBUG && os(iOS)
import Foundation
import WatchConnectivity
import os

enum WatchSpikeReceiver {
  private static let log = Logger(subsystem: "app.vescape.core", category: "WatchSpikeReceiver")

  static func handleReceivedFile(
    _ file: WCSessionFile,
    session: WCSession,
    record: (String, [String: Any?]) -> Void
  ) {
    guard let metadata = file.metadata, metadata[WatchSpikeWire.fileTransferKey] as? Bool == true else {
      return
    }

    let transferId = metadata[WatchSpikeWire.transferIdKey] as? String ?? "unknown"
    let expectedBytes = (metadata[WatchSpikeWire.expectedBytesKey] as? NSNumber)?.intValue ?? -1

    let tempCopy = FileManager.default.temporaryDirectory
      .appendingPathComponent("watch-spike-\(transferId)-\(UUID().uuidString).bin")
    var receivedBytes = -1
    var copyError: String?

    defer {
      // intentional-suppression: temp copy cleanup is best-effort after measuring size.
      try? FileManager.default.removeItem(at: tempCopy)
    }

    do {
      try FileManager.default.copyItem(at: file.fileURL, to: tempCopy)
      let attrs = try FileManager.default.attributesOfItem(atPath: tempCopy.path)
      receivedBytes = (attrs[.size] as? NSNumber)?.intValue ?? -1
    } catch {
      copyError = error.localizedDescription
    }

    let sizeMatched = copyError == nil && expectedBytes >= 0 && receivedBytes == expectedBytes
    let nowWallMs = Int64(Date().timeIntervalSince1970 * 1000)

    log.notice(
      "[WatchSpike] received file id=\(transferId, privacy: .public) expected=\(expectedBytes) actual=\(receivedBytes) matched=\(sizeMatched) error=\(copyError ?? "none", privacy: .public)"
    )
    record(
      "watch_spike_file_received",
      [
        "transfer_id": transferId,
        "expected_bytes": expectedBytes,
        "received_bytes": receivedBytes,
        "size_matched": sizeMatched,
        "error": copyError,
      ]
    )

    var ack: [String: Any] = [
      WatchSpikeWire.ackKey: true,
      WatchSpikeWire.transferIdKey: transferId,
      WatchSpikeWire.expectedBytesKey: expectedBytes,
      WatchSpikeWire.receivedBytesKey: receivedBytes,
      WatchSpikeWire.sizeMatchedKey: sizeMatched,
      WatchSpikeWire.phoneReceivedAtWallMsKey: nowWallMs,
    ]
    if let copyError {
      ack[WatchSpikeWire.errorKey] = copyError
    }

    session.transferUserInfo(ack)
    if session.isReachable {
      session.sendMessage(ack, replyHandler: nil, errorHandler: nil)
    }
  }

  @discardableResult
  static func handleReceivedSummary(
    _ payload: [String: Any],
    record: (String, [String: Any?]) -> Void
  ) -> Bool {
    guard let summary = payload[WatchSpikeWire.summaryKey] as? String else { return false }

    log.notice("[WatchSpike] watch summary received:\n\(summary, privacy: .public)")
    NSLog("[WatchSpike] watch summary received:\n%@", summary)
    record("watch_spike_summary_received", ["summary": summary])

    if let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first {
      let textURL = docs.appendingPathComponent("watch-spike-last-summary.txt")
      // intentional-suppression: writing debug summary text is best-effort.
      try? summary.write(to: textURL, atomically: true, encoding: .utf8)
      if let json = payload[WatchSpikeWire.summaryJsonKey] as? Data {
        let jsonURL = docs.appendingPathComponent("watch-spike-last-summary.json")
        // intentional-suppression: writing debug summary json is best-effort.
        try? json.write(to: jsonURL, options: .atomic)
      }
    }
    return true
  }
}
#endif
