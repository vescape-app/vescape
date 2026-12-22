import { createContext, useContext, type ReactNode } from 'react'

import { theme, type ThemeColor } from '@/constants/theme'

const AccentContext = createContext<ThemeColor | undefined>(undefined)

export function AccentProvider({
  accent,
  children,
}: {
  accent: ThemeColor | undefined
  children: ReactNode
}) {
  const inherited = useContext(AccentContext)
  return <AccentContext.Provider value={accent ?? inherited}>{children}</AccentContext.Provider>
}

export function useInheritedAccent(): ThemeColor | undefined {
  return useContext(AccentContext)
}

export function useAccent(explicit?: ThemeColor): ThemeColor {
  const inherited = useContext(AccentContext)
  return explicit ?? inherited ?? theme.palette.sky.color
}
