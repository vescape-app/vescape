package expo.modules.vescapecore.splash

import android.app.Activity
import android.os.Build
import android.os.Bundle
import android.view.ViewGroup
import expo.modules.core.interfaces.ReactActivityLifecycleListener
import expo.modules.splashscreen.SplashScreenManager

/**
 * Animated launch splash. A native vector overlay ([LaunchSplashView]) goes up as soon as the
 * activity exists, long before JS loads, and plays the sygnet-to-wordmark + radial HUD wireframe
 * intro until JS calls [hide] (and at least until the intro completes).
 *
 * On Android 12+, we override the platform splash exit listener to remove the static system splash
 * immediately (0 ms fade) once our identical overlay is attached, avoiding a ghosted double sygnet.
 *
 * @parity /modules/vescape-core/ios/splash/LaunchSplash.swift
 */
object LaunchSplash : ReactActivityLifecycleListener {
  private const val SETTLE_AFTER_INTRO_MS = 140L

  private var overlay: LaunchSplashView? = null
  private var dismissed = false
  private var hidePending = false

  override fun onCreate(activity: Activity, savedInstanceState: Bundle?) {
    if (dismissed) return
    // Posted so it runs after React Native has set the content view.
    activity.window.decorView.post { attach(activity) }
  }

  private fun attach(activity: Activity) {
    if (dismissed) return
    val decor = activity.window.decorView as ViewGroup
    // Avoid restarting the animation from 0 if the overlay is already attached to this window.
    val existing = overlay
    if (existing != null && existing.parent === decor) return
    // A recreated activity (rotation while splashing) takes the overlay over.
    detach()
    val view = LaunchSplashView(activity)
    decor.addView(
      view,
      ViewGroup.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT,
      ),
    )
    overlay = view

    // Drop the Android 12+ system splash immediately (0 ms) instead of expo-splash-screen's
    // 400 ms fade, so the static sygnet never ghosts over our moving sygnet.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      activity.splashScreen.setOnExitAnimationListener { splashView ->
        splashView.remove()
      }
    }
    SplashScreenManager.hide()

    if (hidePending) {
      scheduleExit(view)
    }
  }

  /** Plays the stroke-erase + background fade exit once the intro has finished. Main thread only. */
  fun hide() {
    if (dismissed) return
    hidePending = true
    val view = overlay ?: run {
      dismissed = true
      return
    }
    scheduleExit(view)
  }

  private fun scheduleExit(view: LaunchSplashView) {
    val remaining = (LaunchSplashView.INTRO_END_MS + SETTLE_AFTER_INTRO_MS) - view.elapsedMs()
    if (remaining <= 0L) {
      startExit(view)
    } else {
      view.postDelayed({ startExit(view) }, remaining)
    }
  }

  private fun startExit(view: LaunchSplashView) {
    if (dismissed || overlay !== view) return
    dismissed = true
    view.startExit(::detach)
  }

  private fun detach() {
    overlay?.let { (it.parent as? ViewGroup)?.removeView(it) }
    overlay = null
  }
}
