#if DEBUG && os(iOS)
import Foundation
import WatchConnectivity
import os

enum WatchSpikeReceiver {
  private struct StoredSummaryMeta: Codable {
    let sentAtWallMs: Int64
    let summaryId: String?
  }

  static let summaryTextFilename = "watch-spike-last-summary.txt"
  static let summaryJsonFilename = "watch-spike-last-summary.json"
  static let summaryMetaFilename = "watch-spike-last-summary-meta.json"

  private static let log = Logger(subsystem: "app.vescape.core", category: "WatchSpikeReceiver")
  private static let summaryLock = NSLock()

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
    let nowWallMs = WatchSpikeClock.wallClockMs()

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
    record: (String, [String: Any?]) -> Void,
    directory: URL? = nil
  ) -> Bool {
    guard let summary = payload[WatchSpikeWire.summaryKey] as? String else { return false }
    let json = payload[WatchSpikeWire.summaryJsonKey] as? Data
    let incomingId = payload[WatchSpikeWire.summaryIdKey] as? String
    let incomingSentAt = extractSentAtWallMs(payload: payload, json: json)
    let docs = directory ?? FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first

    summaryLock.lock()
    defer { summaryLock.unlock() }

    if let docs, let existing = readStoredMeta(in: docs) {
      if let incomingId, incomingId == existing.summaryId {
        log.notice("[WatchSpike] ignored duplicate summary id=\(incomingId, privacy: .public)")
        return true
      }
      let incomingOrder = incomingSentAt ?? Int64.min
      if incomingOrder <= existing.sentAtWallMs {
        log.notice(
          "[WatchSpike] ignored stale summary sentAt=\(incomingOrder) stored=\(existing.sentAtWallMs)"
        )
        record(
          "watch_spike_summary_ignored_stale",
          [
            "incoming_sent_at_ms": incomingSentAt,
            "stored_sent_at_ms": existing.sentAtWallMs,
          ]
        )
        return true
      }
    }

    log.notice("[WatchSpike] watch summary received:\n\(summary, privacy: .public)")
    NSLog("[WatchSpike] watch summary received:\n%@", summary)
    record("watch_spike_summary_received", ["summary": summary])

    if let docs {
      do {
        try FileManager.default.createDirectory(at: docs, withIntermediateDirectories: true)
      } catch {
        log.warning(
          "[WatchSpike] failed to create summary directory: \(error.localizedDescription, privacy: .public)"
        )
      }
      let textURL = docs.appendingPathComponent(summaryTextFilename)
      do {
        try summary.write(to: textURL, atomically: true, encoding: .utf8)
      } catch {
        log.warning(
          "[WatchSpike] failed to write summary text: \(error.localizedDescription, privacy: .public)"
        )
      }
      let jsonURL = docs.appendingPathComponent(summaryJsonFilename)
      if let json {
        do {
          try json.write(to: jsonURL, options: .atomic)
        } catch {
          log.warning(
            "[WatchSpike] failed to write summary json: \(error.localizedDescription, privacy: .public)"
          )
        }
      } else {
        do {
          try FileManager.default.removeItem(at: jsonURL)
        } catch {
          if !isMissingFileError(error) {
            log.warning(
              "[WatchSpike] failed to remove stale summary json: \(error.localizedDescription, privacy: .public)"
            )
          }
        }
      }
      if let incomingSentAt {
        let meta = StoredSummaryMeta(sentAtWallMs: incomingSentAt, summaryId: incomingId)
        do {
          let metaData = try JSONEncoder().encode(meta)
          let metaURL = docs.appendingPathComponent(summaryMetaFilename)
          try metaData.write(to: metaURL, options: .atomic)
        } catch {
          log.warning(
            "[WatchSpike] failed to write summary meta: \(error.localizedDescription, privacy: .public)"
          )
        }
      }
    }
    return true
  }

  private static func extractSentAtWallMs(payload: [String: Any], json: Data?) -> Int64? {
    if let explicit = (payload[WatchSpikeWire.summarySentAtWallMsKey] as? NSNumber)?.int64Value {
      return explicit
    }
    guard let json else { return nil }
    do {
      return try JSONDecoder().decode(WatchSpikeRunSnapshot.self, from: json).savedAtWallMs
    } catch {
      log.warning(
        "[WatchSpike] failed to decode summary json for timestamp: \(error.localizedDescription, privacy: .public)"
      )
      return nil
    }
  }

  private static func readStoredMeta(in docs: URL) -> StoredSummaryMeta? {
    let metaURL = docs.appendingPathComponent(summaryMetaFilename)
    do {
      let data = try Data(contentsOf: metaURL)
      return try JSONDecoder().decode(StoredSummaryMeta.self, from: data)
    } catch {
      if !isMissingFileError(error) {
        log.warning(
          "[WatchSpike] failed to read summary meta: \(error.localizedDescription, privacy: .public)"
        )
      }
    }
    let jsonURL = docs.appendingPathComponent(summaryJsonFilename)
    do {
      let data = try Data(contentsOf: jsonURL)
      let snap = try JSONDecoder().decode(WatchSpikeRunSnapshot.self, from: data)
      return StoredSummaryMeta(sentAtWallMs: snap.savedAtWallMs, summaryId: nil)
    } catch {
      if !isMissingFileError(error) {
        log.warning(
          "[WatchSpike] failed to read summary json: \(error.localizedDescription, privacy: .public)"
        )
      }
    }
    return nil
  }

  private static func isMissingFileError(_ error: Error) -> Bool {
    let nsError = error as NSError
    if let underlying = nsError.userInfo[NSUnderlyingErrorKey] as? NSError,
       underlying.domain == NSPOSIXErrorDomain
    {
      return underlying.code == Int(ENOENT)
    }
    if nsError.domain == NSPOSIXErrorDomain {
      return nsError.code == Int(ENOENT)
    }
    if nsError.domain == NSCocoaErrorDomain {
      return nsError.code == CocoaError.fileReadNoSuchFile.rawValue
        || nsError.code == CocoaError.fileNoSuchFile.rawValue
    }
    return false
  }
}
#endif
