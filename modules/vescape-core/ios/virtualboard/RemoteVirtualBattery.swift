#if DEBUG
import Foundation
import VescapeCore

/// @parity /modules/vescape-core/android/src/debug/java/expo/modules/vescapecore/virtualboard/VirtualBatteries.kt `RemoteVirtualBattery`
internal final class RemoteVirtualBattery: ExternalBatteryTransport {
  private static let session = URLSession(configuration: .ephemeral)

  private let deviceId: String
  private weak var listener: ExternalBatteryTransportListener?
  private var socket: URLSessionWebSocketTask?
  private var ready = false

  init(deviceId: String) {
    self.deviceId = deviceId
  }

  func connect(listener: ExternalBatteryTransportListener) {
    disconnect()
    self.listener = listener
    guard let url = VirtualHubStore.socketUrl(segment: "battery", query: [URLQueryItem(name: "id", value: deviceId)])
    else { return onLost("no Virtual Hub address") }
    let task = Self.session.webSocketTask(with: url)
    socket = task
    task.resume()
    receive(task)
  }

  func write(_ payload: [UInt8]) {
    socket?.send(.data(Data(payload))) { _ in }
  }

  func readRssi() {
    socket?.send(.string(#"{"type":"rssi"}"#)) { _ in }
  }

  func disconnect() {
    listener = nil
    ready = false
    socket?.cancel(with: .normalClosure, reason: nil)
    socket = nil
  }

  private func receive(_ task: URLSessionWebSocketTask) {
    task.receive { [weak self] result in
      DispatchQueue.main.async {
        guard let self, self.socket === task else { return }
        switch result {
        case let .failure(error):
          return self.onLost(error.localizedDescription)
        case let .success(.string(text)):
          self.onText(text)
        case let .success(.data(data)):
          self.listener?.onTransportBytes([UInt8](data))
        case .success:
          break
        }
        if self.socket === task { self.receive(task) }
      }
    }
  }

  private func onText(_ text: String) {
    guard
      // intentional-suppression: an unreadable hub message is skipped
      let message = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any]
    else { return }
    switch message["type"] as? String {
    case "ready":
      ready = true
      listener?.onTransportReady()
    case "rssi":
      if let rssi = message["rssi"] as? Int { listener?.onTransportRssi(rssi) }
    default:
      break
    }
  }

  private func onLost(_ reason: String) {
    NSLog("[VescapeCore] virtual battery lost id=%@ reason=%@", deviceId, reason)
    let closing = listener
    let error: ExternalBatteryError = ready ? .disconnected : .connectFailed
    disconnect()
    closing?.onTransportClosed(error)
  }
}
#endif
