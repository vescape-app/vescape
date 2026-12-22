import Foundation

private let deviceAddress: UInt8 = 0x16
private let readFunction: UInt8 = 0x03
private let cellCountRegister = 0x0200
private let cellVoltageRegister = 0x0020
private let maxCells = 32
private let headerBytes = 5
private let crcBytes = 2

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/battery/SsbmsDriver.kt
public struct SsbmsDriver: BmsDriver {
  public let typeId = "ssbms"
  public let label = "SSBMS"
  public let nameHints = ["SSBMS"]
  public let gatt = BmsGattProfile(
    serviceUuid: "00002760-08c2-11e1-9073-0e8ac72e1001",
    writeUuid: "00002760-08c2-11e1-9073-0e8ac72e0001",
    notifyUuid: "00002760-08c2-11e1-9073-0e8ac72e0002",
    writeWithResponse: false
  )
  public let pollIntervalMs: Int64 = 1_000
  public let replyTimeoutMs: Int64 = 1_500

  public func newReader() -> BmsReader { SsbmsReader() }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/battery/SsbmsDriver.kt `SsbmsReader`
private final class SsbmsReader: BmsReader {
  private struct Read {
    let register: Int
    let count: Int

    var dataBytes: Int { count * 2 }
    var replyBytes: Int { headerBytes + dataBytes + crcBytes }
    var replyHeader: [UInt8] {
      [deviceAddress, readFunction, UInt8(register >> 8), UInt8(register & 0xff), UInt8(dataBytes)]
    }

    var request: [UInt8] {
      let body = [
        deviceAddress, readFunction, UInt8(register >> 8), UInt8(register & 0xff),
        UInt8(count >> 8), UInt8(count & 0xff),
      ]
      let crc = VescPacketCodec.crc16(body)
      return body + [UInt8(crc & 0xff), UInt8(crc >> 8)]
    }
  }

  private var cellCount: Int?
  private var pending: Read?
  private var buffer: [UInt8] = []

  func nextRequest() -> [UInt8] {
    let read = cellCount.map { Read(register: cellVoltageRegister, count: $0) }
      ?? Read(register: cellCountRegister, count: 1)
    pending = read
    buffer = []
    return read.request
  }

  func receive(_ chunk: [UInt8]) -> BmsReply? {
    guard let read = pending else { return nil }
    buffer += chunk
    guard let values = takeReply(read) else { return nil }
    if read.register == cellVoltageRegister {
      pending = nil
      return .cells(values.map { Double($0) / 1000 })
    }
    guard (1...maxCells).contains(values[0]) else { return nil }
    pending = nil
    cellCount = values[0]
    return .requestNext
  }

  private func takeReply(_ read: Read) -> [Int]? {
    while !buffer.isEmpty {
      let aligned = zip(buffer, read.replyHeader).allSatisfy(==)
      if aligned, buffer.count < read.replyBytes { return nil }
      if aligned {
        let crcAt = read.replyBytes - crcBytes
        let crc = UInt16(buffer[crcAt]) | UInt16(buffer[crcAt + 1]) << 8
        if VescPacketCodec.crc16(Array(buffer[..<crcAt])) == crc {
          let values = (0..<read.count).map { index -> Int in
            let at = headerBytes + index * 2
            return Int(buffer[at]) << 8 | Int(buffer[at + 1])
          }
          buffer.removeFirst(read.replyBytes)
          return values
        }
      }
      buffer.removeFirst()
    }
    return nil
  }
}
