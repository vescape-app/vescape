import XCTest

@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/protocol/VescWriteQueueTest.kt
final class VescWriteQueueTests: XCTestCase {
  private func isRemoteInput(_ write: VescWriteQueue.Write?) -> Bool {
    if case .remoteInput = write { return true }
    return false
  }

  func testNeutralRemoteInputReplacesStaleTiltAndPreemptsNormalTraffic() {
    let queue = VescWriteQueue()
    let inFlightPoll: [UInt8] = [1]
    let queuedPoll: [UInt8] = [2]
    let staleTilt: [UInt8] = [3]
    let neutralTilt: [UInt8] = [4]

    queue.enqueueNormal(inFlightPoll)
    XCTAssertEqual(queue.startNext()?.bytes, inFlightPoll)
    queue.enqueueNormal(queuedPoll)
    queue.replaceRemoteInput(staleTilt)
    queue.replaceRemoteInput(neutralTilt, urgent: true)

    queue.completeInFlight()
    let next = queue.startNext()
    XCTAssertTrue(isRemoteInput(next))
    XCTAssertEqual(next?.bytes, neutralTilt)

    queue.completeInFlight()
    XCTAssertEqual(queue.startNext()?.bytes, queuedPoll)
  }

  func testOnlyOneRemoteInputWriteCanWaitBehindInFlightWrite() {
    let queue = VescWriteQueue()
    let first: [UInt8] = [1]
    let latest: [UInt8] = [2]

    queue.replaceRemoteInput(first)
    XCTAssertEqual(queue.startNext()?.bytes, first)
    queue.replaceRemoteInput(latest)
    XCTAssertNil(queue.startNext())

    queue.completeInFlight()
    XCTAssertEqual(queue.startNext()?.bytes, latest)
    queue.completeInFlight()
    XCTAssertNil(queue.startNext())
  }

  func testOrdinaryRemoteInputAndNormalTrafficAlternate() {
    let queue = VescWriteQueue()
    let firstTilt: [UInt8] = [1]
    let poll: [UInt8] = [2]
    let nextTilt: [UInt8] = [3]

    queue.replaceRemoteInput(firstTilt)
    XCTAssertEqual(queue.startNext()?.bytes, firstTilt)
    queue.completeInFlight()
    queue.enqueueNormal(poll)
    queue.replaceRemoteInput(nextTilt)

    XCTAssertEqual(queue.startNext()?.bytes, poll)
    queue.completeInFlight()
    XCTAssertEqual(queue.startNext()?.bytes, nextTilt)
  }

  func testUrgentNeutralTiltPreemptsNormalTraffic() {
    let queue = VescWriteQueue()
    let heldTilt: [UInt8] = [1]
    let poll: [UInt8] = [2]
    let neutralTilt: [UInt8] = [3]

    queue.replaceRemoteInput(heldTilt)
    XCTAssertEqual(queue.startNext()?.bytes, heldTilt)
    queue.completeInFlight()
    queue.enqueueNormal(poll)
    queue.replaceRemoteInput(neutralTilt, urgent: true)

    XCTAssertEqual(queue.startNext()?.bytes, neutralTilt)
  }

  func testRoutineRemoteInputNeverSwallowsAnUnsentUrgentStop() {
    let queue = VescWriteQueue()
    let poll: [UInt8] = [1]
    let neutral: [UInt8] = [2]
    let otherFeatureTick: [UInt8] = [3]
    let newerNeutral: [UInt8] = [4]

    queue.enqueueNormal(poll)
    XCTAssertEqual(queue.startNext()?.bytes, poll)
    queue.replaceRemoteInput(neutral, urgent: true)
    queue.replaceRemoteInput(otherFeatureTick)

    queue.completeInFlight()
    XCTAssertEqual(queue.startNext()?.bytes, neutral)

    queue.completeInFlight()
    queue.replaceRemoteInput(neutral, urgent: true)
    queue.replaceRemoteInput(newerNeutral, urgent: true)
    XCTAssertEqual(queue.startNext()?.bytes, newerNeutral)
  }

  func testHeldStreamNeverAccumulatesBacklog() {
    let queue = VescWriteQueue()

    queue.enqueueNormal([0])
    XCTAssertEqual(queue.startNext()?.bytes, [0])
    for tick in 1...100 {
      queue.replaceRemoteInput([UInt8(tick)])
    }
    queue.completeInFlight()

    XCTAssertEqual(queue.startNext()?.bytes, [100])
    queue.completeInFlight()
    XCTAssertNil(queue.startNext())
  }

  private func frame(_ size: Int) -> [UInt8] { (0..<size).map { UInt8($0 & 0xFF) } }

  private func drain(_ queue: VescWriteQueue) -> [[UInt8]] {
    var writes: [[UInt8]] = []
    while let write = queue.startNext() {
      writes.append(write.bytes)
      queue.completeInFlight()
    }
    return writes
  }

  func testLargeFrameGoesOutAsOrderedChunksWithinTheLimit() {
    let queue = VescWriteQueue()
    let tuneFrame = frame(272)

    queue.enqueueNormal(tuneFrame)
    let writes = drain(queue)

    XCTAssertEqual(writes.map(\.count), Array(repeating: 20, count: 13) + [12])
    XCTAssertEqual(writes.flatMap { $0 }, tuneFrame)
  }

  func testFrameWithinTheLimitGoesOutAsOneWrite() {
    let queue = VescWriteQueue()
    let tuneFrame = frame(272)
    queue.setChunkLimit(514)

    queue.enqueueNormal(tuneFrame)

    XCTAssertEqual(drain(queue), [tuneFrame])
  }

  func testNoWriteRunsBetweenChunksOfOneFrame() {
    let queue = VescWriteQueue()
    let tuneFrame = frame(45)
    let poll: [UInt8] = [255]
    let neutral: [UInt8] = [254]

    queue.enqueueNormal(tuneFrame)
    _ = queue.startNext()
    queue.enqueueNormal(poll)
    queue.replaceRemoteInput(neutral, urgent: true)
    queue.completeInFlight()

    let rest = drain(queue)

    XCTAssertEqual(rest.prefix(2).map(\.count), [20, 5])
    XCTAssertEqual(rest[2], neutral)
    XCTAssertEqual(rest[3], poll)
  }

  func testFailedChunkDropsTheRestOfItsFrame() {
    let queue = VescWriteQueue()
    let poll: [UInt8] = [255]

    queue.enqueueNormal(frame(50))
    queue.enqueueNormal(poll)
    _ = queue.startNext()
    queue.completeInFlight(failed: true)

    XCTAssertEqual(drain(queue), [poll])
  }

  func testClearDropsAPartlySentFrame() {
    let queue = VescWriteQueue()

    queue.enqueueNormal(frame(50))
    _ = queue.startNext()
    queue.clear()

    XCTAssertNil(queue.startNext())
  }

  func testDropNormalRemovesQueuedAndRemainingChunksForMatchingTagOnly() {
    let queue = VescWriteQueue()
    let poll: [UInt8] = [1, 2, 3]
    let setFrame = frame(50)
    let after: [UInt8] = [9, 9]

    queue.enqueueNormal(poll)
    queue.enqueueNormal(setFrame, tag: "config-set:op-1")
    queue.enqueueNormal(after, tag: "config-set:op-2")

    XCTAssertEqual(queue.dropNormal(tag: "config-set:op-1"), 1)
    XCTAssertEqual(drain(queue), [poll, after])

    queue.enqueueNormal(setFrame, tag: "config-set:op-3")
    queue.enqueueNormal(poll)
    let firstChunk = queue.startNext()
    XCTAssertEqual(firstChunk?.bytes.count, 20)
    XCTAssertEqual(queue.dropNormal(tag: "config-set:op-3"), 1)
    queue.completeInFlight()
    XCTAssertEqual(drain(queue), [poll])
  }
}
