import * as Haptics from 'expo-haptics'
import { PushPinIcon } from 'phosphor-react-native'
import { useCallback, useEffect, useMemo, type ReactNode } from 'react'
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import type { BoardQuickControl } from 'vescape-core'

import { interaction, theme } from '@/constants/theme'
import { useResolvedAccentColors, useResolvedNeutralColors } from '@/hooks/useTheme'

interface PinnableBoardSectionProps {
  control: BoardQuickControl
  label: string
  pinned: boolean
  editing: boolean
  onTogglePin: (control: BoardQuickControl) => void
  style?: StyleProp<ViewStyle>
  children: ReactNode
}

const EDIT_SCALE = 0.96
const SCALE_TIMING = { duration: 160 } as const
const LONG_PRESS_MS = 450

export function PinnableBoardSection({
  control,
  label,
  pinned,
  editing,
  onTogglePin,
  style,
  children,
}: PinnableBoardSectionProps) {
  const neutral = useResolvedNeutralColors()
  const accent = useResolvedAccentColors()
  const scale = useSharedValue(editing ? EDIT_SCALE : 1)

  useEffect(() => {
    scale.value = withTiming(editing ? EDIT_SCALE : 1, SCALE_TIMING)
  }, [editing, scale])

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }))

  const handleEditPress = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    onTogglePin(control)
  }, [control, onTogglePin])

  const handleLongPress = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    onTogglePin(control)
  }, [control, onTogglePin])

  const longPressGesture = useMemo(
    () =>
      Gesture.LongPress()
        .enabled(!editing)
        .minDuration(LONG_PRESS_MS)
        .maxDistance(12)
        .runOnJS(true)
        .onStart(handleLongPress),
    [editing, handleLongPress],
  )

  const editBadge = (
    <View
      pointerEvents="none"
      style={[
        styles.editBadge,
        pinned
          ? { backgroundColor: accent.sky.solid, borderColor: accent.sky.solid }
          : { backgroundColor: neutral.surface, borderColor: neutral.border },
      ]}
    >
      <PushPinIcon
        size={13}
        weight={pinned ? 'fill' : 'regular'}
        color={pinned ? accent.sky.onSolid : neutral.textMuted}
      />
    </View>
  )

  const subtleBadge = pinned ? (
    <View pointerEvents="none" style={styles.subtleBadge}>
      <PushPinIcon size={13} weight="fill" color={theme.palette.sky.color} />
    </View>
  ) : null

  return (
    <Animated.View style={[styles.container, style, animatedStyle]}>
      {editing ? (
        <Pressable
          testID={`board-pin-section-${control}`}
          accessibilityRole="button"
          accessibilityLabel={pinned ? `Unpin ${label}` : `Pin ${label}`}
          accessibilityState={{ selected: pinned }}
          onPress={handleEditPress}
          style={({ pressed }) => [
            styles.editTarget,
            pinned && { borderColor: accent.sky.border },
            pressed && { opacity: interaction.pressedOpacity },
          ]}
        >
          <View pointerEvents="none" style={styles.inner}>
            {children}
          </View>
          {editBadge}
        </Pressable>
      ) : (
        <GestureDetector gesture={longPressGesture}>
          <View style={styles.inner}>
            {children}
            {subtleBadge}
          </View>
        </GestureDetector>
      )}
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  container: {
    position: 'relative',
  },
  inner: {
    position: 'relative',
  },
  editTarget: {
    position: 'relative',
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  editBadge: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  subtleBadge: {
    position: 'absolute',
    top: 7,
    right: 7,
    zIndex: 2,
  },
})
