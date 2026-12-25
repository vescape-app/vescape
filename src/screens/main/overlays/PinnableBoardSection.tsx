import * as Haptics from 'expo-haptics'
import { PushPinIcon } from 'phosphor-react-native'
import { useCallback, useMemo, type ReactNode } from 'react'
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import type { BoardQuickControl } from 'vescape-core'

import { interaction } from '@/constants/theme'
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

  return (
    <View style={style}>
      <GestureDetector gesture={longPressGesture}>
        <View
          collapsable={false}
          pointerEvents={editing ? 'none' : 'auto'}
          accessibilityElementsHidden={editing}
          importantForAccessibility={editing ? 'no-hide-descendants' : 'auto'}
          style={styles.content}
        >
          {children}
        </View>
      </GestureDetector>
      {editing && (
        <Pressable
          testID={`board-pin-section-${control}`}
          accessibilityRole="button"
          accessibilityLabel={pinned ? `Unpin ${label}` : `Pin ${label}`}
          accessibilityState={{ selected: pinned }}
          onPress={handleEditPress}
          style={({ pressed }) => [
            StyleSheet.absoluteFill,
            styles.editTarget,
            pressed && { backgroundColor: accent.sky.bg, opacity: interaction.pressedOpacity },
          ]}
        />
      )}
      {editing && pinned && (
        <View pointerEvents="none" style={[styles.pinOutline, { borderColor: accent.sky.color }]} />
      )}
      {(editing || pinned) && (
        <View
          pointerEvents="none"
          style={[
            styles.pinBadge,
            {
              backgroundColor: neutral.surfaceDeep,
              borderColor: pinned ? accent.sky.color : neutral.border,
            },
          ]}
        >
          <PushPinIcon
            size={13}
            weight={pinned ? 'fill' : 'regular'}
            color={pinned ? accent.sky.color : neutral.textMuted}
          />
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
  },
  editTarget: {
    borderRadius: 18,
  },
  pinOutline: {
    position: 'absolute',
    top: -4,
    right: -4,
    bottom: -4,
    left: -4,
    borderWidth: 1.5,
    borderRadius: 22,
  },
  pinBadge: {
    position: 'absolute',
    top: -8,
    right: -8,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
