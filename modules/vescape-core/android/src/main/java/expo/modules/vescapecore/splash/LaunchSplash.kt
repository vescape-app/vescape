package expo.modules.vescapecore.splash

import android.app.Activity
import android.os.Build
import android.os.Bundle
import android.view.ViewGroup
import expo.modules.core.interfaces.ReactActivityLifecycleListener
import expo.modules.splashscreen.SplashScreenManager

// @parity /modules/vescape-core/ios/splash/LaunchSplash.swift
object LaunchSplash : ReactActivityLifecycleListener {
  private const val SETTLE_AFTER_INTRO_MS = 140L

  private var overlay: LaunchSplashView? = null
  private var dismissed = false
  private var hidePending = false

  override fun onCreate(activity: Activity, savedInstanceState: Bundle?) {
    if (dismissed) return
    activity.window.decorView.post { attach(activity) }
  }

  private fun attach(activity: Activity) {
    if (dismissed) return
    val decor = activity.window.decorView as ViewGroup
    val existing = overlay
    if (existing != null && existing.parent === decor) return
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
