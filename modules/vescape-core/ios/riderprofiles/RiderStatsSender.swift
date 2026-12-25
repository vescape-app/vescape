import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/riderprofiles/RiderStatsSender.kt
actor RiderStatsSender {
  static let shared = RiderStatsSender()
  private typealias RideMonths = (ProfileStatsRepository) throws -> Set<String>
  private let defaults = UserDefaults.standard
  private let policy = RiderStatsUploadPolicy(defaults: .standard)
  private var running = false
  private var requests: [Bool] = []
  private var removeCredentialListener: (() -> Void)?
  /// @parity /modules/vescape-core/src/index.ts `RiderStats`
  static let fields = ["distanceM", "rideCount", "rideTimeMs", "topSpeedKmh", "avgSpeedKmh", "longestRideM", "batteryUsedWh", "batteryRegenWh"]

  func foreground() async {
    if removeCredentialListener == nil {
      do { policy.accountId = try DeviceCredentialStore.shared.read()?.accountId }
      catch {
        UnexpectedNativeError.report(operation: "rider_stats_credential_read", category: "monthly_stats", error: error)
        return
      }
      removeCredentialListener = DeviceCredentialStore.shared.addChangeListener {
        do {
          let accountId = try DeviceCredentialStore.shared.read()?.accountId
          Task { await RiderStatsSender.shared.credentialChanged(accountId) }
        } catch {
          UnexpectedNativeError.report(operation: "rider_stats_credential_read", category: "monthly_stats", error: error)
        }
      }
    }
    await trigger(foreground: true)
  }

  private func credentialChanged(_ accountId: String?) async {
    if policy.accountChanged(accountId) { await trigger(foreground: false) }
  }

  func recordingEnded(boardId: String, sinceMs: Int64, throughMs: Int64) async {
    await recordAndSend { try $0.getRecordingMonths(boardId: boardId, sinceMs: sinceMs, throughMs: throughMs) }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/riderprofiles/RiderStatsSender.kt `rangeRebuilt`
  func rangeRebuilt(_ windows: [RideSummariesWindow]) async {
    if !windows.isEmpty { await recordAndSend { try $0.getRebuiltMonths(windows) } }
  }

  private func recordAndSend(_ readMonths: RideMonths) async {
    do { policy.record(try readMonths(ProfileStatsRepository.shared)) }
    catch {
      UnexpectedNativeError.report(operation: "rider_stats_send", category: "monthly_stats", error: error)
      return
    }
    await trigger(foreground: false)
  }

  private func trigger(foreground: Bool) async {
    requests.append(foreground)
    guard !running else { return }
    running = true
    defer { running = false }
    while !requests.isEmpty {
      let foreground = requests.removeFirst()
      do { try await send(foreground: foreground) }
      catch { UnexpectedNativeError.report(operation: "rider_stats_send", category: "monthly_stats", error: error) }
    }
  }

  private func send(foreground: Bool) async throws {
    let store = DeviceCredentialStore.shared
    guard let credential = try store.read() else { return }
    let origin = AppStatusCoordinator.serverBaseUrl
    let credentialOrigin = credential.serverUrl.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    let account = "\(credentialOrigin)/\(credential.accountId)"
    let claimed = policy.claim(account)
    guard credentialOrigin == origin, await onlineAllowed() else { return }
    let backfill = policy.needsBackfill(account)
    let now = Date().timeIntervalSince1970
    let pending = policy.pendingDue(account, claimed: claimed, now: now)
    let scheduled = policy.begin(account, foreground: foreground, now: now)
    guard scheduled || !pending.isEmpty else { return }
    var available = Set<String>()
    if backfill {
      let snapshot = try ProfileStatsRepository.shared.getProfileStatsSnapshot([:])
      guard let months = snapshot["months"] as? [[String: Int]] else { return }
      for month in months { available.insert(String(format: "%04d-%02d", month["year"]!, month["month"]!)) }
    }
    let months = policy.months(
      now: Date(), foreground: foreground && scheduled, pending: pending, backfill: backfill ? available : nil)
    let api = VescapeApi(
      baseUrl: origin,
      appVersion: AppStatusCoordinator.installedMarketingVersion(),
      credentialProvider: {
        guard let current = try store.read(), current.accountId == credential.accountId,
              current.token == credential.token else { return nil }
        return current
      },
      onUnauthorized: {
        if try store.read()?.token == credential.token { try store.reject() }
        Task { @MainActor in AppStatusCoordinator.shared.refresh() }
      }
    )
    var complete = true
    for month in months.sorted().reversed() {
      guard try store.read()?.token == credential.token, await onlineAllowed() else { return }
      let parts = month.split(separator: "-").compactMap { Int($0) }
      let snapshot = try ProfileStatsRepository.shared.getProfileStatsSnapshot(["year": parts[0], "month": parts[1]])
      guard let stats = snapshot["monthly"] as? [String: Any?] else { return }
      let payload = normalizedRiderStats(stats)
      let encoded = try JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])
      let key = "rider_stats_payload:\(account)/\(month)"
      if defaults.data(forKey: key) == encoded {
        policy.sent(account, month: month)
        continue
      }
      let result = await api.request(.put, path: "/api/rider-stats/\(month)", body: payload, auth: .required) { _ in () }
      if case .ok = result, try store.read()?.token == credential.token {
        defaults.set(encoded, forKey: key)
        policy.sent(account, month: month)
      } else {
        complete = false
        policy.failed(account, now: Date().timeIntervalSince1970)
      }
    }
    if backfill { policy.finished(account, complete: complete) }
  }

  private func onlineAllowed() async -> Bool {
    await MainActor.run { !AppStatusCoordinator.shared.onlineBlocked }
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/riderprofiles/RiderStatsSender.kt `RiderStatsUploadPolicy`
final class RiderStatsUploadPolicy {
  private let defaults: UserDefaults
  var accountId: String?
  init(defaults: UserDefaults) { self.defaults = defaults }
  func accountChanged(_ next: String?) -> Bool {
    guard accountId != next else { return false }
    accountId = next
    return next != nil
  }
  func needsBackfill(_ account: String) -> Bool { !defaults.bool(forKey: "rider_stats_backfilled:\(account)") }
  func begin(_ account: String, foreground: Bool, now: Double) -> Bool {
    let key = "rider_stats_foreground:\(account)"
    let last = defaults.double(forKey: key)
    if foreground && !needsBackfill(account) && now >= last && now - last < 3600 { return false }
    if foreground { defaults.set(now, forKey: key) }
    return true
  }
  func months(now: Date, foreground: Bool, pending: Set<String>, backfill: Set<String>?, calendar: Calendar = .current) -> Set<String> {
    if let backfill { return pending.union(backfill) }
    guard foreground else { return pending }
    return pending.union([now, calendar.date(byAdding: .month, value: -1, to: now)!].map { date in
      let parts = calendar.dateComponents([.year, .month], from: date)
      return String(format: "%04d-%02d", parts.year!, parts.month!)
    })
  }
  func finished(_ account: String, complete: Bool) {
    if complete { defaults.set(true, forKey: "rider_stats_backfilled:\(account)") }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/riderprofiles/RiderStatsSender.kt `record`
  func record(_ months: Set<String>) {
    if !months.isEmpty { writePending(Self.unclaimed, readPending(Self.unclaimed).union(months)) }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/riderprofiles/RiderStatsSender.kt `claim`
  func claim(_ account: String) -> Set<String> {
    let months = readPending(Self.unclaimed)
    if !months.isEmpty {
      writePending(account, readPending(account).union(months))
      writePending(Self.unclaimed, [])
    }
    return months
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/riderprofiles/RiderStatsSender.kt `pendingDue`
  func pendingDue(_ account: String, claimed: Set<String>, now: Double) -> Set<String> {
    let last = defaults.double(forKey: "rider_stats_failure:\(account)")
    return now >= last && now - last < Self.pendingRetrySeconds ? claimed : readPending(account)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/riderprofiles/RiderStatsSender.kt `sent`
  func sent(_ account: String, month: String) {
    var pending = readPending(account)
    if pending.remove(month) != nil { writePending(account, pending) }
  }

  func failed(_ account: String, now: Double) { defaults.set(now, forKey: "rider_stats_failure:\(account)") }

  private static let unclaimed = ""
  private static let pendingRetrySeconds: Double = 300
  private func readPending(_ account: String) -> Set<String> {
    Set(defaults.stringArray(forKey: "rider_stats_pending:\(account)") ?? [])
  }
  private func writePending(_ account: String, _ months: Set<String>) {
    defaults.set(months.sorted(), forKey: "rider_stats_pending:\(account)")
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/riderprofiles/RiderStatsSender.kt `normalizedRiderStats`
func normalizedRiderStats(_ stats: [String: Any?]) -> [String: Any] {
  Dictionary(uniqueKeysWithValues: RiderStatsSender.fields.map { field in
    let nullable = ["distanceM", "longestRideM", "batteryUsedWh", "batteryRegenWh"].contains(field)
    let number = (stats[field] as? NSNumber)?.doubleValue
    let maximum: Double
    switch field {
    case "rideCount": maximum = 100_000
    case "rideTimeMs": maximum = 2_678_400_000
    case "topSpeedKmh", "avgSpeedKmh": maximum = 1000
    default: maximum = 1e8
    }
    guard let number, number.isFinite else { return (field, nullable ? NSNull() : 0) }
    let bounded = min(maximum, max(0, number))
    return (field, field == "rideCount" || field == "rideTimeMs" ? bounded.rounded() : bounded)
  })
}
