import { StyleSheet } from 'react-native'

import { resolvePillAccentBackground } from '@/components/controls/pillSelectorShared'
import { resolveAdaptiveColor, theme, type ThemeColor } from '@/constants/theme'
import { useThemeStore } from '@/hooks/useTheme'

export function useInsetControlHighlight(accent: ThemeColor) {
  const appearance = useThemeStore((state) => state.resolvedTheme)
  return [
    styles.highlight,
    {
      backgroundColor: resolvePillAccentBackground(accent, appearance),
      borderColor: theme.alpha(resolveAdaptiveColor(accent, 'dark'), 0.4),
    },
  ]
}

const styles = StyleSheet.create({
  highlight: {
    position: 'absolute',
    top: 2,
    right: 2,
    bottom: 2,
    left: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
})
