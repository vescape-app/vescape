import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { Gesture, GestureDetector, type GestureType } from 'react-native-gesture-handler'
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated'

import { Text } from '@/components/base/Text'
import { GlassSurface } from '@/components/overlays/GlassSurface'
import { interaction, theme, type ThemeColor } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'

interface IconButtonExtensionProps {
  extension: ReactNode
  direction?: 'up' | 'down'
  children: ReactNode
  onPress?: () => void
  disabled?: boolean
  blink?: boolean
  maxHeight?: number
  horizontalPadding?: number
  edgePadding?: number
  scrollEnabled?: boolean
  overflowBlocksGesture?: GestureType | null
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
  maxHeight,
  horizontalPadding = 4,
  edgePadding = 14,
  scrollEnabled = true,
  overflowBlocksGesture,
  testID,
  accessibilityLabel,
}: IconButtonExtensionProps) {
  const [width, setWidth] = useState<number>()
  const [viewportHeight, setViewportHeight] = useState(0)
  const [contentHeight, setContentHeight] = useState(0)
  const overflowing = maxHeight != null && contentHeight > viewportHeight + 1
  const blockedGesture = overflowing ? overflowBlocksGesture : null
  const scrollGesture = useMemo(
    () =>
      blockedGesture
        ? Gesture.Native()
            .blocksExternalGesture(blockedGesture)
            .simultaneousWithExternalGesture(blockedGesture)
        : Gesture.Native(),
    [blockedGesture],
  )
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
  if (extension == null) return children

  const extensionStyle = [
    styles.extension,
    {
      paddingHorizontal: horizontalPadding,
      paddingTop: direction === 'up' ? edgePadding : 8,
      paddingBottom: direction === 'down' ? edgePadding : 8,
    },
  ]
  const contentNode = (
    <Animated.View style={[styles.content, blinkStyle]}>{extension}</Animated.View>
  )

  const extensionContainer = onPress ? (
    <Pressable
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        ...extensionStyle,
        disabled && styles.disabled,
        pressed && { opacity: interaction.pressedOpacity },
      ]}
    >
      {contentNode}
    </Pressable>
  ) : maxHeight != null ? (
    <GestureDetector gesture={scrollGesture}>
      <ScrollView
        testID={testID}
        accessibilityLabel={accessibilityLabel}
        style={[
          styles.scrollExtension,
          { maxHeight },
          width != null &&
            (direction === 'down'
              ? { borderBottomLeftRadius: width / 2, borderBottomRightRadius: width / 2 }
              : { borderTopLeftRadius: width / 2, borderTopRightRadius: width / 2 }),
          disabled && styles.disabled,
        ]}
        contentContainerStyle={extensionStyle}
        showsVerticalScrollIndicator={false}
        bounces={false}
        overScrollMode="never"
        nestedScrollEnabled
        scrollEnabled={scrollEnabled && !disabled}
        onLayout={(event) => setViewportHeight(event.nativeEvent.layout.height)}
        onContentSizeChange={(_, height) => setContentHeight(height)}
      >
        {contentNode}
      </ScrollView>
    </GestureDetector>
  ) : (
    <View
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      style={[...extensionStyle, disabled && styles.disabled]}
    >
      {contentNode}
    </View>
  )

  return (
    <GlassSurface
      style={[
        styles.capsule,
        direction === 'down' && styles.capsuleDown,
        width != null && { width: width + 2, borderRadius: width },
      ]}
    >
      {extensionContainer}
      <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>{children}</View>
    </GlassSurface>
  )
}

interface IconButtonExtensionStatProps {
  value: string
  unit?: string
  color?: ThemeColor
}

export function IconButtonExtensionStat({ value, unit, color }: IconButtonExtensionStatProps) {
  const neutral = useResolvedNeutralColors()
  return (
    <View style={styles.stat}>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        style={[styles.value, { color: color ?? neutral.textPrimary }]}
      >
        {value}
      </Text>
      {unit ? <Text style={[styles.unit, { color: neutral.textSecondary }]}>{unit}</Text> : null}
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
  scrollExtension: {
    alignSelf: 'stretch',
    overflow: 'hidden',
  },
  extension: {
    alignSelf: 'stretch',
    alignItems: 'center',
  },
  content: {
    alignSelf: 'stretch',
    alignItems: 'center',
    gap: 6,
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
