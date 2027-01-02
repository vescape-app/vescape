import { useEffect, useState, type ReactNode } from 'react'
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native'
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated'

import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { useSurfaceColors } from '@/components/controls/surface'
import { GlassSurface } from '@/components/overlays/GlassSurface'
import { theme, type ThemeColor } from '@/constants/theme'

const PIXEL_ROUNDING_TOLERANCE = 1

interface IconButtonExtensionProps {
  extension: ReactNode
  direction?: 'up' | 'down'
  children: ReactNode
  onPress?: () => void
  disabled?: boolean
  blink?: boolean
  testID?: string
  accessibilityLabel?: string
}

export function IconButtonExtension({
  extension,
  direction = 'up',
  children,
  onPress,
  disabled = false,
  blink = false,
  testID,
  accessibilityLabel,
}: IconButtonExtensionProps) {
  const [width, setWidth] = useState<number>()
  const fade = useSharedValue(0)
  useEffect(() => {
    if (!blink) {
      cancelAnimation(fade)
      fade.value = 0
      return
    }
    fade.value = withRepeat(
      withTiming(1, { duration: 700, easing: Easing.inOut(Easing.quad) }),
      -1,
      true,
    )
  }, [blink, fade])
  const blinkStyle = useAnimatedStyle(() => ({ opacity: 1 - fade.value * 0.75 }))
  const handleChildLayout = (event: LayoutChangeEvent) => {
    const measured = event.nativeEvent.layout.width
    setWidth((current) =>
      current != null && Math.abs(measured - current) <= PIXEL_ROUNDING_TOLERANCE
        ? current
        : measured,
    )
  }
  if (extension == null) return children

  return (
    <GlassSurface
      style={[
        styles.capsule,
        direction === 'down' && styles.capsuleDown,
        width != null && { width: width + 2, borderRadius: width },
      ]}
    >
      <Touchable
        testID={testID}
        accessibilityLabel={accessibilityLabel}
        onPress={onPress}
        disabled={disabled || !onPress}
        style={[
          styles.extension,
          direction === 'down' && styles.extensionDown,
          disabled && styles.disabled,
        ]}
      >
        <Animated.View style={[styles.content, blinkStyle]}>{extension}</Animated.View>
      </Touchable>
      <View onLayout={handleChildLayout}>{children}</View>
    </GlassSurface>
  )
}

interface IconButtonExtensionStatProps {
  value: string
  unit?: string
  color?: ThemeColor
}

export function IconButtonExtensionStat({ value, unit, color }: IconButtonExtensionStatProps) {
  const surface = useSurfaceColors()
  return (
    <View style={styles.stat}>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        style={[styles.value, { color: color ?? surface.text }]}
      >
        {value}
      </Text>
      {unit ? <Text style={[styles.unit, { color: surface.textMuted }]}>{unit}</Text> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  capsule: {
    alignSelf: 'flex-start',
    alignItems: 'center',
    margin: -1,
    borderRadius: 999,
    borderColor: theme.control.border,
  },
  capsuleDown: {
    flexDirection: 'column-reverse',
  },
  extension: {
    alignSelf: 'stretch',
    alignItems: 'center',
    paddingTop: 14,
    paddingBottom: 8,
    paddingHorizontal: 4,
  },
  content: {
    alignSelf: 'stretch',
    alignItems: 'center',
    gap: 6,
  },
  extensionDown: {
    paddingTop: 8,
    paddingBottom: 14,
  },
  disabled: {
    opacity: 0.35,
  },
  stat: {
    alignSelf: 'stretch',
    alignItems: 'center',
  },
  value: {
    alignSelf: 'stretch',
    textAlign: 'center',
    fontFamily: 'monospace',
    fontSize: 16,
  },
  unit: {
    fontSize: 9,
    fontWeight: '600',
    marginTop: -2,
  },
})
