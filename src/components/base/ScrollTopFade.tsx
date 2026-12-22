import { StyleSheet, View } from 'react-native'

import { theme } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'

export const SCROLL_TOP_FADE_HEIGHT = 14

export function ScrollTopFade() {
  const neutral = useResolvedNeutralColors()
  return (
    <View
      pointerEvents="none"
      style={[
        styles.fade,
        {
          experimental_backgroundImage: `linear-gradient(to bottom, ${neutral.bg} 0%, ${theme.alpha(neutral.bg, 0)} 100%)`,
        },
      ]}
    />
  )
}

const styles = StyleSheet.create({
  fade: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: SCROLL_TOP_FADE_HEIGHT,
    zIndex: 1,
  },
})
