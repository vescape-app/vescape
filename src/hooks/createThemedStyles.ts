import { StyleSheet, type ImageStyle, type TextStyle, type ViewStyle } from 'react-native'

import {
  accentColors,
  controlColors,
  neutralColors,
  resolveAdaptiveColor,
  telemetryColors,
  theme,
  type ResolvedTheme,
} from '@/constants/theme'
import { useThemeStore } from '@/hooks/useTheme'

type StatusName = keyof typeof theme.status
type StatusColors = Record<keyof (typeof theme.status)[StatusName], string>

function resolveStatusColors(appearance: ResolvedTheme) {
  return Object.fromEntries(
    Object.entries(theme.status).map(([name, colors]) => [
      name,
      Object.fromEntries(
        Object.entries(colors).map(([key, color]) => [
          key,
          resolveAdaptiveColor(color, appearance),
        ]),
      ),
    ]),
  ) as Record<StatusName, StatusColors>
}

function resolveThemeTokens(appearance: ResolvedTheme) {
  return {
    neutral: neutralColors[appearance],
    control: controlColors[appearance],
    palette: accentColors[appearance],
    status: resolveStatusColors(appearance),
    telemetry: telemetryColors[appearance],
    alpha: theme.alpha,
  }
}

export type ThemeTokens = ReturnType<typeof resolveThemeTokens>

type StyleValue = ViewStyle | TextStyle | ImageStyle
type StyleKey = keyof ViewStyle | keyof TextStyle | keyof ImageStyle
type KnownStyleKeys<T> = {
  [Name in keyof T]: { [Key in Exclude<keyof T[Name], StyleKey>]: never }
}

export function createThemedStyles<T extends Record<string, StyleValue>>(
  build: (t: ThemeTokens) => T & KnownStyleKeys<T>,
): () => T {
  const sheets: Partial<Record<ResolvedTheme, T>> = {}
  const sheetFor = (appearance: ResolvedTheme) =>
    (sheets[appearance] ??= StyleSheet.create(build(resolveThemeTokens(appearance))))
  return () => sheetFor(useThemeStore((state) => state.resolvedTheme))
}
