import ExpoModulesCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/service/AutoConnectProvider.kt
/// @platform-diff Android's peer is `CoreForegroundService`: the process is kept alive by the
/// service, so it is never relaunched and needs no restoration hook.
public final class VescapeLaunchSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    NSLog("[VescAutoConnect] didFinishLaunchingWithOptions")
    LaunchSplash.install()
    Task { await RiderStatsSender.shared.foreground() }
    BoardSessionController.shared.prepareForLaunch()
    AppVisibility.observe(BoardSessionController.shared)
    AccessorySessionController.shared.prepareForLaunch()
    ExternalBatterySessionController.shared.load()
    BoardSessionController.shared.startWatchMirror()
    return false
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/service/AutoConnectProvider.kt `AppVisibility`
private enum AppVisibility {
  static func observe(_ controller: BoardSessionController) {
    observe(UIApplication.willEnterForegroundNotification) { controller.appVisible = true }
    observe(UIApplication.didBecomeActiveNotification) {
      controller.appVisible = true
      controller.connects.appResumed()
    }
    observe(UIApplication.didEnterBackgroundNotification) { controller.appVisible = false }
  }

  private static func observe(_ name: Notification.Name, _ body: @escaping @MainActor () -> Void) {
    NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in
      MainActor.assumeIsolated(body)
    }
  }
}
