import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/battery/BmsDriver.kt `BmsGattProfile`
public struct BmsGattProfile: Equatable, Sendable {
  public let serviceUuid: String
  public let writeUuid: String
  public let notifyUuid: String
  public let writeWithResponse: Bool
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/battery/BmsDriver.kt `BmsReply`
public enum BmsReply: Equatable, Sendable {
  case requestNext
  case cells([Double])
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/battery/BmsDriver.kt `BmsReader`
public protocol BmsReader: AnyObject {
  func nextRequest() -> [UInt8]
  func receive(_ chunk: [UInt8]) -> BmsReply?
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/battery/BmsDriver.kt `BmsDriver`
/// @platform-diff Android also declares the MTU to request; iOS negotiates it without the app.
public protocol BmsDriver: Sendable {
  var typeId: String { get }
  var label: String { get }
  var nameHints: [String] { get }
  var gatt: BmsGattProfile { get }
  var pollIntervalMs: Int64 { get }
  var replyTimeoutMs: Int64 { get }

  func newReader() -> BmsReader
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/battery/BmsDriver.kt `BmsDrivers`
public enum BmsDrivers {
  public static let all: [BmsDriver] = [SsbmsDriver()]

  public static func byTypeId(_ typeId: String) -> BmsDriver? {
    all.first { $0.typeId == typeId }
  }

  public static func matchingName(_ name: String?) -> BmsDriver? {
    guard let name else { return nil }
    return all.first { driver in
      driver.nameHints.contains { name.range(of: $0, options: .caseInsensitive) != nil }
    }
  }
}
