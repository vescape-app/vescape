import { createContext, useContext, type ReactNode } from 'react'

import { useSurface } from '@/components/controls/surface'
import {
  accentNameFromColor,
  resolveAccentColor,
  type AccentRole,
  type Surface,
} from '@/constants/surfaceColors'
import { resolveAdaptiveColor, theme, type AccentName, type ThemeColor } from '@/constants/theme'
import { useThemeStore } from '@/hooks/useTheme'

const AccentContext = createContext<AccentName | undefined>(undefined)

export function AccentProvider({
  accent,
  children,
}: {
  accent: ThemeColor | undefined
  children: ReactNode
}) {
  const inherited = useContext(AccentContext)
  const hue = accent !== undefined ? accentNameFromColor(accent) : undefined
  return <AccentContext.Provider value={hue ?? inherited}>{children}</AccentContext.Provider>
}

export function useInheritedAccent(): AccentName | undefined {
  return useContext(AccentContext)
}

export function useAccent(explicit?: ThemeColor): ThemeColor {
  const inherited = useContext(AccentContext)
  if (explicit !== undefined) {
    if (typeof explicit === 'string' && explicit in theme.palette) {
      const hue = accentNameFromColor(explicit)
      if (hue) return theme.palette[hue].color
    }
    return explicit
  }
  return inherited ? theme.palette[inherited].color : theme.palette.sky.color
}

export function useAccentColor(
  accent?: ThemeColor,
  role: AccentRole = 'icon',
  override?: Surface,
): string {
  const resolvedTheme = useThemeStore((state) => state.resolvedTheme)
  const surface = useSurface(override)
  const inherited = useContext(AccentContext)

  if (accent !== undefined) {
    const hue = accentNameFromColor(accent)
    if (hue) return resolveAccentColor(hue, role, surface, resolvedTheme)
    return resolveAdaptiveColor(accent, surface === 'control' ? 'dark' : resolvedTheme)
  }

  const hue = inherited ?? 'sky'
  return resolveAccentColor(hue, role, surface, resolvedTheme)
}
