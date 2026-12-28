import { useAccentColor } from '@/components/controls/accent'
import { neutralColors, theme, type ThemeColor } from '@/constants/theme'
import { useColoredAction, useResolvedControlColors, useThemeStore } from '@/hooks/useTheme'

export const CONTROL_INK = neutralColors.dark

export function useColoredControlSurface(accent: ThemeColor) {
  const onNavy = useThemeStore((state) => state.resolvedTheme) === 'light'
  const control = useResolvedControlColors()
  const tint = useAccentColor(accent, 'icon', 'control')
  return {
    tint,
    tintSoft: theme.alpha(tint, 0.6),
    selected: useColoredAction(accent),
    unselected: onNavy ? control.background : theme.alpha(tint, 0),
  }
}
