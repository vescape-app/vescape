import Foundation
import Network
import os
#if canImport(Sentry)
import Sentry
#endif

private let maintenanceLaunchDelay: TimeInterval = 10
private let maintenanceInputDebounce: TimeInterval = 3
private let maintenanceProgressEmitInterval: TimeInterval = 0.25
private let maintenanceHistoryRevisionInterval: TimeInterval = 3

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MaintenanceRunner.kt `MaintenanceJobStatus`
enum MaintenanceJobStatus: String {
  case pending
  case running
  case done
  case waitingForNetwork
  case failed
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MaintenanceRunner.kt `MaintenanceJobState`
/// @parity /modules/vescape-core/src/index.ts `MaintenanceJobState`
struct MaintenanceJobState {
  let id: String
  var status: MaintenanceJobStatus = .pending
  var done = 0
  var total = 0
  var lastRunAtMs: Int64?
  var lastDurationMs: Int64?
  var lastError: String?

  var map: [String: Any?] {
    ["id": id, "status": status.rawValue, "done": done, "total": total,
     "lastRunAtMs": lastRunAtMs, "lastDurationMs": lastDurationMs, "lastError": lastError]
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MaintenanceRunner.kt `MaintenanceRunner`
final class MaintenanceRunner {
  static let shared = MaintenanceRunner()

  private static let log = Logger(subsystem: "app.vescape.core", category: "MaintenanceRunner")
  private let queue = DispatchQueue(label: "app.vescape.maintenance", qos: .utility)
  private let workQueue = DispatchQueue(label: "app.vescape.maintenance.work", qos: .utility)
  private let jobs: [MaintenanceJob] = maintenanceJobs
  private let monitor = NWPathMonitor()

  private var started = false
  private var running = false
  private var rerun = false
  private var runGeneration = 0
  private var debounce: DispatchWorkItem?
  private var closureCheck: DispatchWorkItem?
  private var closureCheckAtMs = Int64.max
  private let http = URLSessionMaintenanceHttp()
  private var online = false

  private var states: [String: MaintenanceJobState]
  private var runningId: String?
  private var historyRevision = 0
  private var lastRevisionAt = Date.distantPast
  private var revisionPending = false
  private var lastProgressEmitAt = Date.distantPast
  private var invalidated = Set<String>()

  private let publishedLock = NSLock()
  private var published: [String: Any?] = [:]
  private let sinkLock = NSLock()
  private var sink: (([String: Any?]) -> Void)?

  private init() {
    states = Dictionary(uniqueKeysWithValues: maintenanceJobs.map { ($0.id, MaintenanceJobState(id: $0.id)) })
    published = buildSnapshot()
  }

  var onChange: (([String: Any?]) -> Void)? {
    get { sinkLock.lock(); defer { sinkLock.unlock() }; return sink }
    set { sinkLock.lock(); sink = newValue; sinkLock.unlock() }
  }

  func snapshot() -> [String: Any?] {
    publishedLock.lock()
    defer { publishedLock.unlock() }
    return published
  }

  func start() {
    queue.async {
      guard !self.started else { return }
      self.started = true
      self.monitor.pathUpdateHandler = { [weak self] path in self?.queue.async { self?.networkChanged(path.status == .satisfied) } }
      self.monitor.start(queue: self.queue)
      self.queue.asyncAfter(deadline: .now() + maintenanceLaunchDelay) {
        self.triggerLocked("launch")
      }
    }
  }

  func trigger(_ reason: String) {
    queue.async { self.triggerLocked(reason) }
  }

  func onSettingChanged(_ key: String) {
    queue.async {
      guard self.jobs.contains(where: { $0.inputKeys.contains(key) }) else { return }
      self.debounce?.cancel()
      let item = DispatchWorkItem {
        self.runGeneration += 1
        self.rerun = true
        self.triggerLocked("input:\(key)")
      }
      self.debounce = item
      self.queue.asyncAfter(deadline: .now() + maintenanceInputDebounce, execute: item)
    }
  }

  func onDatabaseReplaced() {
    queue.async {
      guard self.started else { return }
      self.triggerLocked("database_replaced")
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MaintenanceRunner.kt `invalidateRideSummaries`
  func invalidateRideSummaries() throws {
    let id = RideSummariesJob.jobId
    let fence = DatabaseReplacementFence.process
    _ = try fence.write(ticket: fence.ticket()) {
      try VescapeDatabase.requirePool().write { try deleteMaintenanceFingerprint($0, id: id) }
    }
    queue.async {
      self.invalidated.insert(id)
      if self.runningId == id { self.runGeneration += 1 }
      self.triggerLocked("invalidate:\(id)")
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MaintenanceRunner.kt `notifyHistoryChanged`
  func notifyHistoryChanged() {
    queue.async {
      self.bumpHistoryRevisionLocked()
      self.publishLocked()
    }
  }

  private func triggerLocked(_ reason: String) {
    guard started else { return }
    if running { rerun = true; return }
    running = true
    breadcrumb("pass", ["reason": reason])
    workQueue.async { self.runPasses() }
  }

  private func onQueue<T>(_ block: () -> T) -> T { queue.sync(execute: block) }

  private func runPasses() {
    while true {
      let generation: Int = onQueue { rerun = false; return runGeneration }
      if RecordingStorageFailure.value() == nil {
        do {
          let settings = try AppDataRepository.shared.getSettings()
          for job in jobs { runIfStale(job, settings: settings, generation: generation) }
        } catch {
          Self.log.error("Maintenance settings read failed: \(error.localizedDescription, privacy: .public)")
        }
      }
      let again: Bool = onQueue {
        if rerun { return true }
        running = false
        return false
      }
      if !again { return }
    }
  }

  private func runIfStale(_ job: MaintenanceJob, settings: [String: Any?], generation: Int) {
    let fingerprint = maintenanceFingerprint(job, settings: settings)
    let fence = DatabaseReplacementFence.process
    let ticket = fence.ticket()
    let scope = MaintenanceJobScope(
      writer: { try VescapeDatabase.requirePool() },
      fence: fence,
      ticket: ticket,
      isCancelled: { [unowned self] in onQueue { runGeneration != generation } },
      progress: { [unowned self] done, total in progress(job.id, done: done, total: total) },
      committed: { [unowned self] in chunkCommitted(job.id) },
      sealFailure: { key, error in TelemetryRepository.shared.recordSealFailure(key, error) },
      diagnostic: { name, properties in TelemetryRepository.shared.recordDiagnosticEvent(eventName: name, properties: properties) },
      http: http
    )
    let stale: Bool
    do {
      if onQueue({ invalidated.contains(job.id) }) {
        try scope.chunk { try deleteMaintenanceFingerprint($0, id: job.id) }
        onQueue { _ = invalidated.remove(job.id) }
      }
      stale = try job.hasWork(scope, settings: settings)
    } catch is MaintenanceRunFenced {
      onQueue { rerun = true }
      return
    } catch is MaintenanceRunCancelled {
      return
    } catch {
      fail(job, fingerprint: fingerprint, error: error, startedAt: Date())
      return
    }
    if !stale {
      update(job.id) { $0.status = .done; $0.done = 0; $0.total = 0 }
      return
    }
    if job.requiresNetwork && !onQueue({ online }) {
      update(job.id) { $0.status = .waitingForNetwork }
      return
    }
    let startedAt = Date()
    onQueue { runningId = job.id }
    update(job.id) {
      $0.status = .running; $0.done = 0; $0.total = 0
      $0.lastRunAtMs = Int64(startedAt.timeIntervalSince1970 * 1000); $0.lastError = nil
    }
    breadcrumb("start", ["job": job.id, "fingerprint": fingerprint])
    var status: MaintenanceJobStatus
    do {
      try job.begin(scope, settings: settings)
      switch try job.run(scope, settings: settings) {
      case .completed:
        try job.complete(scope, settings: settings)
        breadcrumb("finish", ["job": job.id])
        status = .done
      case .deferred(let retryAtMs):
        breadcrumb("deferred", ["job": job.id, "retryAtMs": retryAtMs])
        scheduleClosureCheck(retryAtMs)
        status = job.requiresNetwork && !onQueue({ online }) ? .waitingForNetwork : .pending
      }
    } catch is MaintenanceRunFenced {
      breadcrumb("cancel", ["job": job.id, "reason": "database_replaced"])
      onQueue { rerun = true }
      status = .pending
    } catch is MaintenanceRunCancelled {
      breadcrumb("cancel", ["job": job.id, "reason": "restart"])
      status = .pending
    } catch {
      fail(job, fingerprint: fingerprint, error: error, startedAt: startedAt)
      return
    }
    finishRun(job.id, startedAt: startedAt) { $0.status = status }
  }

  private func fail(_ job: MaintenanceJob, fingerprint: String, error: Error, startedAt: Date) {
    Self.log.error("Maintenance Job \(job.id, privacy: .public) failed: \(error.localizedDescription, privacy: .public)")
#if canImport(Sentry)
    let event = Event(error: error)
    event.tags = ["maintenance.job": job.id]
    event.extra = ["maintenance.fingerprint": fingerprint]
    SentrySDK.capture(event: event)
#endif
    finishRun(job.id, startedAt: startedAt) {
      $0.status = .failed
      $0.lastError = error.localizedDescription
    }
  }

  private func finishRun(_ id: String, startedAt: Date, _ change: (inout MaintenanceJobState) -> Void) {
    onQueue {
      runningId = nil
      if var state = states[id] {
        change(&state)
        state.lastDurationMs = Int64(Date().timeIntervalSince(startedAt) * 1000)
        states[id] = state
      }
      if revisionPending { bumpHistoryRevisionLocked() }
      publishLocked()
    }
  }

  private func scheduleClosureCheck(_ retryAtMs: Int64) {
    queue.async {
      if let pending = self.closureCheck, !pending.isCancelled, self.closureCheckAtMs <= retryAtMs { return }
      self.closureCheck?.cancel()
      self.closureCheckAtMs = retryAtMs
      let item = DispatchWorkItem {
        self.closureCheck = nil
        self.closureCheckAtMs = Int64.max
        self.triggerLocked("ride_closure")
      }
      self.closureCheck = item
      let delay = max(0, TimeInterval(retryAtMs) / 1000 - Date().timeIntervalSince1970) + 1
      self.queue.asyncAfter(deadline: .now() + delay, execute: item)
    }
  }

  private func progress(_ id: String, done: Int, total: Int) {
    breadcrumb("chunk", ["job": id, "done": done, "total": total], log: false)
    onQueue {
      states[id]?.done = done
      states[id]?.total = total
      let now = Date()
      guard now.timeIntervalSince(lastProgressEmitAt) >= maintenanceProgressEmitInterval || done >= total else { return }
      lastProgressEmitAt = now
      publishLocked()
    }
  }

  private func chunkCommitted(_ jobId: String) {
    if jobId == "telemetryStorage" || jobId == "rideSummaries" {
      SyncCoordinator.shared.notifyDataChanged()
    }
    onQueue {
      revisionPending = true
      if Date().timeIntervalSince(lastRevisionAt) >= maintenanceHistoryRevisionInterval {
        bumpHistoryRevisionLocked()
        publishLocked()
      }
    }
  }

  private func bumpHistoryRevisionLocked() {
    revisionPending = false
    lastRevisionAt = Date()
    historyRevision += 1
  }

  private func update(_ id: String, _ change: (inout MaintenanceJobState) -> Void) {
    onQueue {
      if var state = states[id] { change(&state); states[id] = state }
      publishLocked()
    }
  }

  private func publishLocked() {
    let snapshot = buildSnapshot()
    publishedLock.lock()
    published = snapshot
    publishedLock.unlock()
    onChange?(snapshot)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MaintenanceRunner.kt `buildSnapshot`
  /// @parity /modules/vescape-core/src/index.ts `MaintenanceState`
  private func buildSnapshot() -> [String: Any?] {
    ["running": runningId != nil,
     "historyRevision": historyRevision,
     "jobs": jobs.compactMap { states[$0.id]?.map }]
  }

  private func networkChanged(_ isOnline: Bool) {
    let wasOnline = online
    online = isOnline
    if isOnline && !wasOnline && jobs.contains(where: { $0.requiresNetwork }) { triggerLocked("network") }
  }

  private func breadcrumb(_ event: String, _ data: [String: Any], log: Bool = true) {
    if log {
      Self.log.info("\(event, privacy: .public) \(String(describing: data), privacy: .public)")
    } else {
      Self.log.debug("\(event, privacy: .public) \(String(describing: data), privacy: .public)")
    }
#if canImport(Sentry)
    let crumb = Breadcrumb(level: .info, category: "maintenance")
    crumb.message = event
    crumb.data = data
    SentrySDK.addBreadcrumb(crumb)
#endif
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MaintenanceRunner.kt `OkHttpMaintenanceHttp`
private final class URLSessionMaintenanceHttp: MaintenanceHttp {
  private let session: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = 30
    configuration.timeoutIntervalForResource = 30
    return URLSession(configuration: configuration)
  }()

  func get(_ url: String, isCancelled: @escaping () -> Bool) throws -> MaintenanceHttpResponse {
    guard let requestUrl = URL(string: url) else { throw URLError(.badURL) }
    let done = DispatchSemaphore(value: 0)
    var result: Result<MaintenanceHttpResponse, Error> = .failure(URLError(.unknown))
    let task = session.dataTask(with: requestUrl) { data, response, error in
      if let error {
        result = .failure(error)
      } else if let http = response as? HTTPURLResponse {
        let retryAfter = http.value(forHTTPHeaderField: "Retry-After").flatMap(Self.retryAfterSeconds)
        result = .success(MaintenanceHttpResponse(status: http.statusCode, body: data, retryAfterSeconds: retryAfter))
      } else {
        result = .failure(URLError(.badServerResponse))
      }
      done.signal()
    }
    task.resume()
    while done.wait(timeout: .now() + 0.5) == .timedOut {
      if isCancelled() {
        task.cancel()
        throw MaintenanceRunCancelled()
      }
    }
    return try result.get()
  }

  private static let httpDate: DateFormatter = {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.timeZone = TimeZone(identifier: "GMT")
    formatter.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
    return formatter
  }()

  private static func retryAfterSeconds(_ header: String) -> Int64? {
    let value = header.trimmingCharacters(in: .whitespaces)
    if let seconds = Int64(value) { return seconds }
    guard let date = httpDate.date(from: value) else { return nil }
    return max(0, Int64(date.timeIntervalSinceNow))
  }
}
