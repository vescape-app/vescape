import CoreBluetooth
import VescapeCore
import XCTest
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/connection/BoardPresenceScannerTest.kt
@MainActor
final class BoardPresenceScannerTests: XCTestCase {
  private let boardId = UUID().uuidString
  private var scheduler: TestScheduler!
  private var central: PresenceTestCentral!
  private var centralsMade = 0
  private var authorized = true
  private var seen: [String] = []
  private var scanner: BoardPresenceScanner!

  override func setUp() {
    scheduler = TestScheduler()
    central = PresenceTestCentral()
    centralsMade = 0
    authorized = true
    seen = []
    scanner = BoardPresenceScanner(
      scheduler: scheduler,
      isAuthorized: { [unowned self] in authorized },
      makeCentral: { [unowned self] _ in
        centralsMade += 1
        return central
      }
    )
    scanner.onSeen = { [unowned self] in seen.append($0) }
  }

  func testSightingsReportTheWatchedIdWhateverItsCase() {
    scanner.watch([boardId.lowercased()])
    scheduler.advance(1_000)
    XCTAssertTrue(central.scanning)

    scanner.seen(boardId)
    scanner.seen(UUID().uuidString)
    XCTAssertEqual(seen, [boardId.lowercased()])

    scanner.watch([])
    scanner.seen(boardId)
    XCTAssertEqual(seen.count, 1)
    XCTAssertFalse(central.scanning)
  }

  func testEveryWaitStartsItsOwnScanSoAnEarlierSightingIsNotHeldBack() {
    scanner.watch([boardId])
    scheduler.advance(1_000)
    scanner.seen(boardId)
    scanner.watch([])
    scanner.watch([boardId])
    scheduler.advance(1_000)

    XCTAssertEqual(central.scansStarted, 2)
    XCTAssertTrue(central.scanning)
  }

  func testTheScanReturnsWhenBluetoothDoes() {
    central.state = .poweredOff
    scanner.watch([boardId])
    scheduler.advance(1_000)
    XCTAssertFalse(central.scanning)

    setRadio(.poweredOn)
    XCTAssertTrue(central.scanning)
    central.scanning = false
    setRadio(.poweredOff)
    XCTAssertFalse(central.scanning)
    setRadio(.poweredOn)
    XCTAssertTrue(central.scanning)
  }

  func testNoCentralIsMadeBeforeBluetoothIsAllowed() {
    authorized = false
    scanner.watch([boardId])
    scheduler.advance(1_000)
    XCTAssertEqual(centralsMade, 0)

    authorized = true
    scanner.authorizationMayHaveChanged()
    XCTAssertEqual(centralsMade, 1)
    XCTAssertTrue(central.scanning)
  }

  private func setRadio(_ state: CBManagerState) {
    central.state = state
    scanner.radioStateChanged()
  }
}

private final class PresenceTestCentral: VescCentralManager {
  var state: CBManagerState = .poweredOn
  var scanning = false
  var scansStarted = 0

  func knownPeripherals(_ identifiers: [UUID]) -> [VescPeripheral] { [] }
  func connectedPeripherals(_ serviceUUIDs: [CBUUID]) -> [VescPeripheral] { [] }
  func connect(_ peripheral: VescPeripheral, options: [String: Any]?) {}
  func cancelPeripheralConnection(_ peripheral: VescPeripheral) {}
  func scanForPeripherals(withServices serviceUUIDs: [CBUUID]?, options: [String: Any]?) {
    scanning = true
    scansStarted += 1
  }
  func stopScan() { scanning = false }
}
