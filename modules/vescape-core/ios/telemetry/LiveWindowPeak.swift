import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/LiveWindowPeak.kt
/// @platform-diff iOS has no live metric-sanitizer exclusions, so nothing re-labels past samples and
/// there is no `invalidate`.
internal final class LiveWindowPeak {
  private struct Entry {
    let value: Double
    var count: Int
  }

  private let select: ([String: Any?]) -> Double?
  private var deque: [Entry] = []
  private var head = 0

  init(select: @escaping ([String: Any?]) -> Double?) {
    self.select = select
  }

  func add(_ row: [String: Any?]) {
    guard let value = select(row), !value.isNaN else { return }
    while deque.count > head && deque[deque.count - 1].value < value {
      deque.removeLast()
    }
    if deque.count > head && deque[deque.count - 1].value == value {
      deque[deque.count - 1].count += 1
    } else {
      deque.append(Entry(value: value, count: 1))
    }
  }

  func evict(_ row: [String: Any?]) {
    guard head < deque.count, let value = select(row) else { return }
    if deque[head].value == value {
      if deque[head].count > 1 {
        deque[head].count -= 1
      } else {
        head += 1
        if head == deque.count {
          deque.removeAll(keepingCapacity: true)
          head = 0
        } else if head >= 64 && head * 2 >= deque.count {
          deque.removeFirst(head)
          head = 0
        }
      }
    }
  }

  func reset() {
    deque.removeAll(keepingCapacity: false)
    head = 0
  }

  func value(_ window: [[String: Any?]]) -> Double? {
    head < deque.count ? deque[head].value : nil
  }
}
