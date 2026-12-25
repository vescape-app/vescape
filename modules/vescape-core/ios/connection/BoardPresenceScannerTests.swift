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
  private var bluetoothOff = 0
  private var scanner: BoardPresenceScanner!

  override func setUp() {
    scheduler = TestScheduler()
    central = PresenceTestCentral()
    centralsMade = 0
    authorized = true
    seen = []
    bluetoothOff = 0
    scanner = BoardPresenceScanner(
      scheduler: scheduler,
      isAuthorized: { [unowned self] in authorized },
      makeCentral: { [unowned self] _ in
        centralsMade += 1
        return central
      }
    )
    scanner.onSeen = { [unowned self] in seen.append("\($0) \($1)") }
    scanner.onBluetoothOff = { [unowned self] in bluetoothOff += 1 }
  }

  func testSightingsReportEveryWatchedBoardWhateverTheCaseOfItsId() {
    let other = UUID()
    scanner.watch([boardId.lowercased(), other.uuidString])
    scheduler.advance(1_000)
    XCTAssertTrue(central.scanning)

    scanner.discovered(UUID(uuidString: boardId)!, rssi: -50)
    scanner.discovered(UUID(), rssi: -40)
    scanner.discovered(other, rssi: 127)
    XCTAssertEqual(seen, ["\(boardId.lowercased()) -50", "\(other.uuidString) -127"])

    scanner.watch([])
    scanner.discovered(other, rssi: -50)
    XCTAssertEqual(seen.count, 2)
    XCTAssertFalse(central.scanning)
  }

  func testChangingTheWatchedBoardsKeepsTheRunningScan() {
    scanner.watch([boardId])
    scheduler.advance(1_000)
    XCTAssertEqual(central.options?[CBCentralManagerScanOptionAllowDuplicatesKey] as? Bool, true)

    let other = UUID()
    scanner.watch([boardId, other.uuidString])
    scanner.watch([other.uuidString])
    scanner.retry()
    scheduler.advance(1_000)

    XCTAssertEqual(central.scansStarted, 1)
    scanner.discovered(UUID(uuidString: boardId)!, rssi: -50)
    scanner.discovered(other, rssi: -60)
    XCTAssertEqual(seen, ["\(other.uuidString) -60"])
  }

  func testAVirtualBoardAnnouncedBeforeItIsWatchedIsReportedWhenItIs() {
    scanner.watch(["vb:a"])
    scanner.announce("vb:b", rssi: -60)
    XCTAssertEqual(seen, [])
    XCTAssertTrue(scanner.isAnnounced("vb:b"))

    scanner.watch(["vb:a", "vb:b"])
    XCTAssertEqual(seen, ["vb:b -60"])
    XCTAssertEqual(centralsMade, 0)

    scanner.withdraw("vb:b")
    XCTAssertFalse(scanner.isAnnounced("vb:b"))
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
    XCTAssertEqual(bluetoothOff, 1)
    setRadio(.poweredOn)
    XCTAssertTrue(central.scanning)
  }

  func testNoCentralIsMadeBeforeBluetoothIsAllowed() {
    authorized = false
    scanner.watch([boardId])
    scheduler.advance(1_000)
    XCTAssertEqual(centralsMade, 0)

    authorized = true
    scanner.retry()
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
  var options: [String: Any]?

  func knownPeripherals(_ identifiers: [UUID]) -> [VescPeripheral] { [] }
  func connectedPeripherals(_ serviceUUIDs: [CBUUID]) -> [VescPeripheral] { [] }
  func connect(_ peripheral: VescPeripheral, options: [String: Any]?) {}
  func cancelPeripheralConnection(_ peripheral: VescPeripheral) {}
  func scanForPeripherals(withServices serviceUUIDs: [CBUUID]?, options: [String: Any]?) {
    scanning = true
    scansStarted += 1
    self.options = options
  }
  func stopScan() { scanning = false }
}
