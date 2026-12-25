import Foundation
import VescapeCore
#if os(iOS)
import WatchConnectivity

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchTelemetryPusher.kt
/// @platform-diff Android looks up target nodes through a blocking Play-services IPC and caches
/// them on a TTL. `WCSession` publishes `isReachable` as a property with no per-send lookup, so
/// there is nothing to cache and no node set to invalidate.
final class WatchTelemetryPusher: NSObject, WCSessionDelegate, WatchSessionLink {
  private let record: (String, [String: Any?]) -> Void
  var onCommand: ((WatchCommand) -> Void)?
  var onWatchAppAvailable: (() -> Void)?
  var onWatchReachable: (() -> Void)?
  var onWatchSession: ((_ payload: Data, _ live: Bool) -> Void)?
  private var session: WCSession?
  private var activeIssue: String?
  private var lastReachable: Bool?
  private var desiredBattery: WatchLastBattery?
  private var wakeGate = WatchBatteryWakeGate()
  private var budgetExhausted = false

  private lazy var coldState = WatchColdState(
    canWrite: { [weak self] in
      self?.watchAppInstalled ?? false
    },
    context: { [weak self] in self?.session?.applicationContext ?? [:] },
    write: { [weak self] merged in
      guard let session = self?.session, session.activationState == .activated else {
        throw WatchColdStateError.sessionNotActivated
      }
      try session.updateApplicationContext(merged)
    },
    record: { [weak self] name, props in self?.record(name, props) }
  )

  private(set) lazy var mapTiles = WatchMapTilePusher(
    session: { [weak self] in
      guard let session = self?.session, session.activationState == .activated else { return nil }
      return session
    },
    putList: { [weak self] in self?.pushColdState(channel: watchMapTilesChannel, payload: $0) }
  )

  init(record: @escaping (String, [String: Any?]) -> Void) {
    self.record = record
    super.init()
  }

  var watchAppInstalled: Bool {
    guard WCSession.isSupported() else { return false }
    let session = WCSession.default
    return session.activationState == .activated && session.isPaired && session.isWatchAppInstalled
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchMirrorPresence.kt
  var canPush: Bool {
    guard let session, session.activationState == .activated else { return false }
    return session.isPaired && session.isWatchAppInstalled && session.isReachable
  }

  func start() {
    guard WCSession.isSupported() else {
      reportIssue("watch_session_unsupported")
      return
    }
    guard session == nil else { return }
    let session = WCSession.default
    session.delegate = self
    self.session = session
    session.activate()
  }

  func pushColdState(channel: String, payload: [String: Any]) {
    coldState.put(channel: channel, payload: payload)
  }

  var onColdStateDelivered: ((String) -> Void)? {
    get { coldState.onDelivered }
    set { coldState.onDelivered = newValue }
  }

  func pushLastBattery(_ battery: WatchLastBattery?) {
    desiredBattery = battery
    pushColdState(channel: watchLastBatteryChannel, payload: battery?.payload ?? [:])
    wakeComplication()
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchStandaloneConfig.kt `WatchStandaloneConfigPusher`
  func pushStandaloneColdState(_ payload: Data) {
    pushColdState(
      channel: StandaloneWireChannel.configChannel,
      payload: [StandaloneWireChannel.configDataKey: payload]
    )
  }

  private func wakeComplication() {
    guard let session, session.activationState == .activated,
      session.isPaired, session.isWatchAppInstalled, session.isComplicationEnabled else { return }
    let remaining = session.remainingComplicationUserInfoTransfers
    if remaining <= WatchBatteryWakeGate.reserve {
      if !budgetExhausted { record("watch_complication_budget_exhausted", ["remaining": remaining]) }
      budgetExhausted = true
      return
    }
    budgetExhausted = false
    guard wakeGate.shouldSend(desiredBattery) else { return }
    session.transferCurrentComplicationUserInfo([watchLastBatteryChannel: desiredBattery?.payload ?? [:]])
  }

  var onColdStateFailed: ((String) -> Void)? {
    get { coldState.onFailed }
    set { coldState.onFailed = newValue }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchTelemetryPusher.kt `pushRouteStatus`
  func pushRouteStatus(_ status: WatchRouteStatus) {
    guard let session, canPush else { return }
    session.sendMessage([watchRouteStatusMessageKey: WatchRouteStatusCodec.encode(status)], replyHandler: nil) { [weak self] error in
      self?.reportIssue("watch_frame_send_failed", ["path": watchRouteStatusMessageKey, "error": error.localizedDescription])
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchRideNoticePusher.kt `WatchRideNoticePusher`
  func pushRideNotices(_ notices: [RideNotice], sentAtMs: Int64) {
    let frame = RideNoticeFrameCodec.encode(rideNoticeFrame(notices, sentAtMs: sentAtMs))
    pushColdState(channel: watchRideNoticesChannel, payload: [watchRideNoticesFrameKey: frame])
    guard let session, canPush else { return }
    session.sendMessage([watchRideNoticesChannel: frame], replyHandler: nil) { [weak self] error in
      self?.reportIssue("watch_frame_send_failed", ["path": watchRideNoticesChannel, "error": error.localizedDescription])
    }
  }

  func pushFrame(_ frame: Data) {
    guard let session, canPush else { return }
    session.sendMessageData(
      frame,
      replyHandler: nil,
      errorHandler: { [weak self] error in
        self?.reportIssue("watch_frame_send_failed", ["error": error.localizedDescription])
      }
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchTelemetryPusher.kt `pushRideTogetherFrame`
  func pushRideTogetherFrame(_ frame: Data) {
    guard let session, canPush else { return }
    session.sendMessage(
      [watchRideTogetherMessageKey: frame],
      replyHandler: nil,
      errorHandler: { [weak self] error in
        self?.reportIssue("watch_frame_send_failed", ["path": watchRideTogetherMessageKey, "error": error.localizedDescription])
      }
    )
  }

  func session(
    _ session: WCSession,
    activationDidCompleteWith activationState: WCSessionActivationState,
    error: Error?
  ) {
    record(
      "watch_session_activated",
      [
        "state": activationState.rawValue,
        "paired": session.isPaired,
        "app_installed": session.isWatchAppInstalled,
        "reachable": session.isReachable,
        "error": error?.localizedDescription,
      ]
    )
    if activationState == .activated {
      DispatchQueue.main.async {
        self.coldState.flush()
        self.wakeComplication()
        if self.watchAppInstalled { self.onWatchAppAvailable?() }
      }
      receiveStoredWatchSession(session.receivedApplicationContext)
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchCommandListenerService.kt
  func session(_ session: WCSession, didReceiveMessageData messageData: Data) {
    guard let command = WatchCommandCodec.decode(messageData) else { return }
    onCommand?(command)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchStandaloneListenerService.kt
  func session(
    _ session: WCSession,
    didReceiveMessage message: [String: Any],
    replyHandler: @escaping ([String: Any]) -> Void
  ) {
#if DEBUG
    if WatchSpikeReceiver.handleReceivedSummary(message, record: record) {
      replyHandler(["ok": true])
      return
    }
#endif
    if let data = message[StandaloneWireChannel.clockMessageKey] as? Data,
       let pong = handleStandaloneClockPing(data) {
      replyHandler([StandaloneWireChannel.clockMessageKey: pong])
      return
    }
    receiveWatchSession(message)
    replyHandler([:])
  }

  func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
#if DEBUG
    if WatchSpikeReceiver.handleReceivedSummary(message, record: record) { return }
#endif
    if let data = message[StandaloneWireChannel.clockMessageKey] as? Data,
       let pong = handleStandaloneClockPing(data) {
      session.sendMessage([StandaloneWireChannel.clockMessageKey: pong], replyHandler: nil, errorHandler: nil)
    }
    receiveWatchSession(message)
  }

#if DEBUG
  func session(_ session: WCSession, didReceive file: WCSessionFile) {
    WatchSpikeReceiver.handleReceivedFile(file, session: session, record: record)
  }

  func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any]) {
    _ = WatchSpikeReceiver.handleReceivedSummary(userInfo, record: record)
  }
#endif

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchStandaloneListenerService.kt `onDataChanged`
  func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
    receiveStoredWatchSession(applicationContext)
  }

  private func receiveStoredWatchSession(_ context: [String: Any]) {
    if let payload = context[StandaloneWireChannel.sessionMessageKey] as? Data { onWatchSession?(payload, false) }
  }

  private func receiveWatchSession(_ message: [String: Any]) {
    if let payload = message[StandaloneWireChannel.sessionMessageKey] as? Data { onWatchSession?(payload, true) }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchSessionMessages.kt `send`
  func send(_ key: String, _ payload: Data, onReply: ((Data) -> Void)?, onNotSent: @escaping () -> Void) {
    guard let session, session.activationState == .activated, session.isReachable else { return onNotSent() }
    let replyHandler: (([String: Any]) -> Void)? = onReply.map { onReply in
      { reply in if let payload = reply[key] as? Data { onReply(payload) } }
    }
    session.sendMessage([key: payload], replyHandler: replyHandler) { [weak self] error in
      self?.record("watch_session_message_failed", ["path": key, "error": error.localizedDescription])
      if (error as? WCError)?.code != .messageReplyTimedOut { onNotSent() }
    }
  }

  func session(_ session: WCSession, didFinish fileTransfer: WCSessionFileTransfer, error: Error?) {
    mapTiles.finished(fileTransfer, error: error)
  }

  func sessionReachabilityDidChange(_ session: WCSession) {
    guard self.session != nil else { return }
    let reachable = session.isReachable
    guard reachable != lastReachable else { return }
    lastReachable = reachable
    record("watch_reachability_changed", ["reachable": reachable])
    if reachable {
      reportRecovered()
      onWatchReachable?()
    }
  }

  func sessionWatchStateDidChange(_ session: WCSession) {
    guard self.session != nil else { return }
    record(
      "watch_state_changed",
      ["paired": session.isPaired, "app_installed": session.isWatchAppInstalled]
    )
    mapTiles.watchStateChanged()
    if session.activationState == .activated && session.isPaired && session.isWatchAppInstalled {
      DispatchQueue.main.async {
        self.coldState.flush()
        self.wakeComplication()
        self.onWatchAppAvailable?()
      }
    }
  }

  func sessionDidBecomeInactive(_ session: WCSession) {
    mapTiles.watchStateChanged()
  }

  func sessionDidDeactivate(_ session: WCSession) {
    guard self.session != nil else { return }
    session.activate()
  }

  private func reportIssue(_ name: String, _ properties: [String: Any?] = [:]) {
    if activeIssue != name {
      record(name, properties)
    }
    activeIssue = name
  }

  private func reportRecovered() {
    guard let resolved = activeIssue else { return }
    activeIssue = nil
    record("watch_frame_send_recovered", ["after": resolved])
  }
}
#endif

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchRideNoticePusher.kt `toRideNoticeFrame`
func rideNoticeFrame(_ notices: [RideNotice], sentAtMs: Int64) -> RideNoticeFrame {
  RideNoticeFrame(
    sentAtMs: sentAtMs,
    notices: notices.map { notice in
      let severity: RideNoticeFrameSeverity
      switch notice.content.severity {
      case .critical: severity = .critical
      case .warning: severity = .warning
      case .info: severity = .info
      }
      return RideNoticeFrameItem(
        id: notice.id, rev: notice.rev, severity: severity,
        title: notice.content.title, details: notice.content.details,
        expiresAtMs: notice.content.expiresAt
      )
    }
  )
}
