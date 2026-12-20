import { BlurTargetView } from 'expo-blur'
import { createContext, useContext, useRef, type RefObject } from 'react'
import type { View } from 'react-native'

import { BLUR_SUPPORTED } from '@/components/overlays/blurSupport'

const DrawerBlurContext = createContext<RefObject<View | null> | undefined>(undefined)

export function DrawerBlurProvider({ children }: { children: React.ReactNode }) {
  const target = useRef<View | null>(null)
  return (
    <DrawerBlurContext value={target}>
      <BlurTargetView ref={target} style={{ flex: 1 }}>
        {children}
      </BlurTargetView>
    </DrawerBlurContext>
  )
}

export function useDrawerBlurTarget() {
  const blurTarget = useContext(DrawerBlurContext)
  const canBlur = blurTarget != null && BLUR_SUPPORTED
  return { blurTarget, canBlur }
}
