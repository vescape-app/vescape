import UIKit

// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/splash/LaunchSplash.kt
@MainActor
enum LaunchSplash {
  private static let ignoredRootPrefixes = ["EXDevLauncher", "RCTLogBox", "RCTDevMenu", "EXDevMenu"]

  private static var observer: NSObjectProtocol?
  private static var overlay: LaunchSplashView?
  private static var dismissed = false

  static func install() {
    guard observer == nil, !dismissed else { return }
    observer = NotificationCenter.default.addObserver(
      forName: UIWindow.didBecomeKeyNotification,
      object: nil,
      queue: .main
    ) { note in
      MainActor.assumeIsolated {
        guard let window = note.object as? UIWindow, hostsApp(window) else { return }
        if let observer { NotificationCenter.default.removeObserver(observer) }
        observer = nil
        attach(to: window)
      }
    }
  }

  static func hide() {
    dismissed = true
    if let observer { NotificationCenter.default.removeObserver(observer) }
    observer = nil
    guard let view = overlay else { return }
    overlay = nil
    view.startExit()
  }

  private static func attach(to window: UIWindow) {
    guard !dismissed else { return }
    let splash = LaunchSplashView(frame: window.bounds)
    splash.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    window.addSubview(splash)
    overlay = splash
  }

  private static func hostsApp(_ window: UIWindow) -> Bool {
    guard let root = window.rootViewController else { return false }
    let name = String(describing: type(of: root))
    return !ignoredRootPrefixes.contains { name.hasPrefix($0) }
  }
}
