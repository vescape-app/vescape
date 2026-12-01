import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/SessionTransport.kt `SessionTransportListener`
public protocol SessionTransportListener: AnyObject {
  func onTransportConnected()
  func onTransportSubscribing()
  func onTransportReady()
  func onTransportDisconnected(intentional: Bool, status: Int?, message: String?)
  func onTransportFailure(code: String, message: String)
  func onTransportBytes(_ chunk: [UInt8])
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/SessionTransport.kt `SessionTransport`
/// @platform-diff Android can drop a link without marking it intentional, so the next disconnect
/// callback still drives reconnect; iOS always disconnects intentionally.
public protocol SessionTransport: AnyObject {
  func connect(deviceId: String)
  func disconnect()
  func close()
  @discardableResult
  func sendPayload(_ payload: [UInt8], tag: String?) -> Bool
  func cancelQueuedPayloads(tag: String)
  @discardableResult
  func sendRemoteInput(_ payload: [UInt8], urgent: Bool) -> Bool
}

extension SessionTransport {
  @discardableResult
  public func sendPayload(_ payload: [UInt8]) -> Bool {
    sendPayload(payload, tag: nil)
  }

  public func close() {}

  public func cancelQueuedPayloads(tag: String) {}
}
