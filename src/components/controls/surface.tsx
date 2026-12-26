import { createContext, useContext, type ReactNode } from 'react'

import {
  resolveSurfaceColors,
  resolveTextTone,
  type Surface,
  type SurfaceColors,
  type TextTone,
} from '@/constants/surfaceColors'
import { useThemeStore } from '@/hooks/useTheme'

const SurfaceContext = createContext<Surface>('neutral')

export function SurfaceProvider({
  surface = 'neutral',
  children,
}: {
  surface?: Surface
  children: ReactNode
}) {
  return <SurfaceContext.Provider value={surface}>{children}</SurfaceContext.Provider>
}

export function useSurface(override?: Surface): Surface {
  const inherited = useContext(SurfaceContext)
  return override ?? inherited
}

export function useSurfaceColors(override?: Surface): SurfaceColors {
  const resolvedTheme = useThemeStore((state) => state.resolvedTheme)
  const surface = useSurface(override)
  return resolveSurfaceColors(surface, resolvedTheme)
}

export function useToneColor(tone: TextTone, override?: Surface): string {
  const resolvedTheme = useThemeStore((state) => state.resolvedTheme)
  const surface = useSurface(override)
  return resolveTextTone(tone, surface, resolvedTheme)
}
