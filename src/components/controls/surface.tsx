import { createContext, useContext, type ReactNode } from 'react'

import { resolveSurfaceColors, type Surface, type SurfaceColors } from '@/constants/surfaceColors'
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
