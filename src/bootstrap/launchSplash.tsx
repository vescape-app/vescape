import { usePathname, useRootNavigationState } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { useEffect, type PropsWithChildren } from 'react'
import { hideLaunchSplash } from 'vescape-core'
import { create } from 'zustand'

import { routes } from '@/navigation/routes'

const MAX_LAUNCH_SPLASH_MS = 5_000

export const useLaunchSplashStore = create(() => ({ dismissed: false }))

export function dismissLaunchSplash() {
  if (useLaunchSplashStore.getState().dismissed) return
  useLaunchSplashStore.setState({ dismissed: true })
  void SplashScreen.hideAsync()
  void hideLaunchSplash()
}

export function LaunchSplash({ children }: PropsWithChildren) {
  const pathname = usePathname()
  const navigationKey = useRootNavigationState()?.key
  const dismissed = useLaunchSplashStore((state) => state.dismissed)

  useEffect(() => {
    if (navigationKey && pathname !== routes.home) dismissLaunchSplash()
  }, [navigationKey, pathname])

  useEffect(() => {
    if (dismissed) return
    const timeout = setTimeout(dismissLaunchSplash, MAX_LAUNCH_SPLASH_MS)
    return () => clearTimeout(timeout)
  }, [dismissed])

  return children
}
