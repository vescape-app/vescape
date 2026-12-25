import Foundation
import VescapeCore

/// @platform-diff `WCSession` talks to one paired watch and names no node, so every message has this source.
let pairedWatchSourceId = "paired-watch"

protocol WatchSessionLink: AnyObject {
  func send(
    _ key: String, _ payload: Data, onReply: ((Data) -> Void)?, onNotSent: @escaping () -> Void
  )
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchSessionMessages.kt
/// @platform-diff The watch answers a yield in the `WCSession` reply; Android sends the answer as its own message.
/// TODO(watchOS parity): the watchOS app sends its session status and answers a yield with #844.
@MainActor
final class WatchSessionMessages {
  weak var link: WatchSessionLink?
  var onStatus: ((_ sourceId: String, _ status: WatchSessionStatus, _ live: Bool) -> Void)?
  var onYielded: ((_ sourceId: String, _ reply: YieldedReply) -> Void)?

  private var storedStatus: Data?
  private let record: (String, [String: Any?]) -> Void

  init(record: @escaping (String, [String: Any?]) -> Void) {
    self.record = record
  }

  func requestStatus() {
    link?.send(StandaloneWireChannel.sessionMessageKey, Data(), onReply: nil, onNotSent: {})
  }

  func sendYield(_ request: YieldRequest, onNotSent: @escaping @MainActor () -> Void) {
    guard let link, let payload = encoding("yield", { try StandaloneMessageCodec.encodeYieldRequest(request) }) else {
      return onNotSent()
    }
    link.send(
      StandaloneWireChannel.yieldMessageKey, payload,
      onReply: { reply in onMain { [weak self] in self?.yielded(reply) } },
      onNotSent: { onMain(onNotSent) }
    )
  }

  func sendComplete(_ message: TakeoverComplete) {
    guard let payload = encoding("takeover complete", { try StandaloneMessageCodec.encodeTakeoverComplete(message) })
    else { return }
    link?.send(StandaloneWireChannel.takeoverCompleteMessageKey, payload, onReply: nil, onNotSent: {})
  }

  func received(_ payload: Data, live: Bool) {
    if !live { storedStatus = payload }
    decoding("session") {
      onStatus?(pairedWatchSourceId, try StandaloneMessageCodec.decodeWatchSessionStatus(payload), live)
    }
  }

  func watchReachable() {
    if let storedStatus { received(storedStatus, live: false) }
  }

  private func yielded(_ payload: Data) {
    decoding("yielded") { onYielded?(pairedWatchSourceId, try StandaloneMessageCodec.decodeYieldedReply(payload)) }
  }

  private func encoding(_ message: String, _ encode: () throws -> Data) -> Data? {
    do { return try encode() } catch {
      invalid(message, error)
      return nil
    }
  }

  private func decoding(_ message: String, _ handle: () throws -> Void) {
    do { try handle() } catch { invalid(message, error) }
  }

  private func invalid(_ message: String, _ error: Error) {
    record("watch_session_message_invalid", ["operation": "watch", "message": "\(message): \(error)"])
  }
}
