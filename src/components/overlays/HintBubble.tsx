import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'

import { Text } from '@/components/base/Text'
import { theme, type ThemeColor } from '@/constants/theme'

const HINT_HEIGHT = 28
const HINT_MAX_WIDTH = 220
const FADE_IN_MS = 140
const FADE_OUT_MS = 1_800

export interface Hint {
  text: string
  accent: { color: ThemeColor; text: ThemeColor }
  centerY: number
}

interface HintBubbleProps {
  hint: Hint | null
  side: 'left' | 'right'
  offset: number
  testID?: string
}

export function HintBubble({ hint, side, offset, testID }: HintBubbleProps) {
  const [shown, setShown] = useState(hint)
  if (hint && hint !== shown) setShown(hint)

  const visible = hint != null
  const opacity = useSharedValue(0)
  useEffect(() => {
    opacity.set(
      visible
        ? withTiming(1, { duration: FADE_IN_MS })
        : withTiming(0, { duration: FADE_OUT_MS, easing: Easing.in(Easing.quad) }, (finished) => {
            if (finished) scheduleOnRN(setShown, null)
          }),
    )
  }, [opacity, visible])
  const fadeStyle = useAnimatedStyle(() => ({ opacity: opacity.value }))

  if (!shown) return null

  return (
    <Animated.View
      pointerEvents="none"
      testID={testID}
      style={[
        styles.anchor,
        side === 'left'
          ? { right: offset, alignItems: 'flex-end' }
          : { left: offset, alignItems: 'flex-start' },
        { top: shown.centerY - HINT_HEIGHT / 2 },
        fadeStyle,
      ]}
    >
      <View style={[styles.bubble, { borderColor: theme.alpha(shown.accent.color, 0.3) }]}>
        <Text numberOfLines={1} style={[styles.text, { color: shown.accent.text }]}>
          {shown.text}
        </Text>
      </View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  anchor: {
    position: 'absolute',
    width: HINT_MAX_WIDTH,
  },
  bubble: {
    minHeight: HINT_HEIGHT,
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderRadius: 999,
    borderWidth: 1,
    backgroundColor: theme.alpha(theme.neutral.surfaceDeep, 0.6),
  },
  text: {
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
})
