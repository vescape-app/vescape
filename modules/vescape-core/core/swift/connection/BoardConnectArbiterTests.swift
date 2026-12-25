import XCTest
@testable import VescapeCore

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/connection/BoardConnectArbiterTest.kt
@MainActor
final class BoardConnectArbiterTests: XCTestCase {
  private struct Contract: Decodable {
    struct Facts: Decodable {
      let enabled: Bool?
      let manualDisconnect: Bool?
      let restartWindow: Bool?
      let canScan: Bool?
      let heldByWatch: Bool?
    }
    struct Event: Decodable {
      let type: String
      let token: Int64?
      let origin: String?
      let board: String?
      let code: String?
      let byRider: Bool?
      let active: Bool?
      let held: Bool?
      let facts: Facts?
    }
    struct Step: Decodable {
      let event: Event
      let state: String
      let effects: [String]
    }
    struct Scenario: Decodable {
      let name: String
      let steps: [Step]
    }
    let scenarios: [Scenario]
  }

  func testFollowsTheSharedContract() throws {
    let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    let data = try Data(contentsOf: root.appendingPathComponent("../../../shared/board-connect-arbiter-contract.json"))
    for scenario in try JSONDecoder().decode(Contract.self, from: data).scenarios {
      var state: BoardConnectState = .idle
      for (index, step) in scenario.steps.enumerated() {
        let result = BoardConnectArbiter.reduce(state, try event(step.event))
        state = result.state
        XCTAssertEqual(describe(state), step.state, "\(scenario.name), step \(index)")
        XCTAssertEqual(result.effects.map(describe), step.effects, "\(scenario.name), step \(index)")
      }
    }
  }

  func testAnEventRaisedByAnEffectRunsAfterTheCurrentEffects() {
    var log: [String] = []
    var arbiter: BoardConnectArbiter!
    arbiter = BoardConnectArbiter { [unowned self] effect in
      log.append(describe(effect))
      switch effect {
      case let .load(token, _): arbiter.dispatch(.loaded(token: token, boardId: "A"))
      case .clearManualDisconnect: arbiter.dispatch(.stop(byRider: false))
      default: break
      }
    }

    arbiter.dispatch(.start(token: arbiter.nextToken(), origin: .rider, boardId: "A"))

    XCTAssertEqual(log, ["load 1 rider", "clear", "begin 1 rider A", "end 1"])
    XCTAssertEqual(arbiter.state, .idle)
  }

  private func event(_ json: Contract.Event) throws -> BoardConnectEvent {
    func token() throws -> Int64 { try XCTUnwrap(json.token) }
    func board() throws -> String { try XCTUnwrap(json.board) }
    func origin() throws -> BoardConnectOrigin { try XCTUnwrap(json.origin.flatMap(BoardConnectOrigin.init)) }
    let facts = BoardConnectFacts(
      enabled: json.facts?.enabled ?? true,
      manualDisconnect: json.facts?.manualDisconnect ?? false,
      restartWindow: json.facts?.restartWindow ?? false,
      canScan: json.facts?.canScan ?? true,
      heldByWatch: json.facts?.heldByWatch ?? false
    )
    switch json.type {
    case "start": return .start(token: try token(), origin: try origin(), boardId: json.board, facts: facts)
    case "boardKnown": return .boardKnown(token: try token(), boardId: try board())
    case "loaded": return .loaded(token: try token(), boardId: try board(), facts: facts)
    case "loadFailed":
      return .loadFailed(token: try token(), error: .init(code: try XCTUnwrap(json.code), message: "Load failed"))
    case "boardNearby": return .boardNearby(token: try token())
    case "sessionConnected": return .sessionConnected(token: try token())
    case "sessionLinkLost": return .sessionLinkLost(token: try token(), heldByWatch: try XCTUnwrap(json.held))
    case "watchHold": return .watchHoldChanged(boardId: try board(), held: try XCTUnwrap(json.held))
    case "watchTakeover": return .watchTakeoverStarted
    case "sessionEnded": return .sessionEnded(token: try token())
    case "stop": return .stop(byRider: try XCTUnwrap(json.byRider))
    case "linking": return .linkingChanged(active: try XCTUnwrap(json.active))
    case "linkSession": return .startLinkSession(token: try token())
    case "selected": return .boardSelected(boardId: json.board)
    case "boardChanged": return .boardChanged(boardId: try board())
    case "disallowed": return .disallowed(origin: try origin())
    default: throw NSError(domain: "Unknown event \(json.type)", code: 1)
    }
  }

  private func describe(_ state: BoardConnectState) -> String {
    switch state {
    case .idle: return "idle"
    case .linking: return "linking"
    case let .waiting(waiting): return "waiting \(waiting.token) \(waiting.boardId)"
    case let .session(session):
      return "session \(session.token) \(session.origin.rawValue) \(session.boardId)"
        + (session.connected ? " connected" : "") + (session.linkLost ? " lost" : "")
    case let .resolving(resolving):
      return "resolving \(resolving.token) \(resolving.origin.rawValue) \(resolving.boardId ?? "?")"
        + (resolving.replacing.map { " over \($0.token)" } ?? "")
        + (resolving.nearbyBoardId.map { " nearby \($0)" } ?? "")
    }
  }

  private func describe(_ effect: BoardConnectEffect) -> String {
    switch effect {
    case let .load(token, origin): return "load \(token) \(origin.rawValue)"
    case let .begin(token, origin, boardId, replacing):
      return "begin \(token) \(origin.rawValue) \(boardId)" + (replacing.map { " over \($0)" } ?? "")
    case let .end(token): return "end \(token)"
    case let .beginLinkSession(token): return "beginLink \(token)"
    case .endLinkSession: return "endLink"
    case let .storeManualDisconnect(boardId): return "store \(boardId)"
    case .clearManualDisconnect: return "clear"
    case let .reject(token, error): return "reject \(token) \(error.code)"
    case .tryLaunch: return "tryLaunch"
    case .nothingToDo: return "nothingToDo"
    }
  }
}
