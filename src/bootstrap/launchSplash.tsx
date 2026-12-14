import { usePathname, useRootNavigationState } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { PropsWithChildren } from 'react'
import { hideLaunchSplash } from 'vescape-core'

import { routes } from '@/navigation/routes'

const HomeLaunchContext = createContext<(() => void) | null>(null)

export function LaunchSplash({ children }: PropsWithChildren) {
  const pathname = usePathname()
  const navigationKey = useRootNavigationState()?.key
  const [homeSettled, setHomeSettled] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const dismissalStarted = useRef(false)
  const settleHome = useCallback(() => setHomeSettled(true), [])

  useEffect(() => {
    if (!navigationKey || (pathname === routes.home && !homeSettled) || dismissalStarted.current) {
      return
    }
    dismissalStarted.current = true
    void SplashScreen.hideAsync()
    void hideLaunchSplash()
    setDismissed(true)
  }, [homeSettled, navigationKey, pathname])

  return <HomeLaunchContext value={dismissed ? null : settleHome}>{children}</HomeLaunchContext>
}

export function useSettleHomeLaunch() {
  return useContext(HomeLaunchContext)
}
