package expo.modules.vescapecore.splash

import android.app.Activity
import android.os.Build
import android.os.Bundle
import android.view.ViewGroup
import androidx.annotation.MainThread
import expo.modules.core.interfaces.ReactActivityLifecycleListener
import expo.modules.splashscreen.SplashScreenManager

// @parity /modules/vescape-core/ios/splash/LaunchSplash.swift
object LaunchSplash : ReactActivityLifecycleListener {
  private var overlay: LaunchSplashView? = null
  private var dismissed = false

  @MainThread
  override fun onCreate(activity: Activity, savedInstanceState: Bundle?) {
    if (dismissed) return
    activity.window.decorView.post { attach(activity) }
  }

  @MainThread
  private fun attach(activity: Activity) {
    if (dismissed) return
    val decor = activity.window.decorView as ViewGroup
    val existing = overlay
    if (existing != null && existing.parent === decor) return
    existing?.let(::detach)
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
  }

  @MainThread
  fun hide() {
    if (dismissed) return
    dismissed = true
    val view = overlay ?: return
    overlay = null
    view.startExit { detach(view) }
  }

  @MainThread
  private fun detach(view: LaunchSplashView) {
    (view.parent as? ViewGroup)?.removeView(view)
  }
}
