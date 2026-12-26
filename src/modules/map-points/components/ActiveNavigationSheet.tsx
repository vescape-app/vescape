import { XIcon } from 'phosphor-react-native'
import { useMemo } from 'react'
import { StyleSheet, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  interpolate,
  Keyframe,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'

import { useFormat } from '@/hooks/useFormat'
import { IconButton } from '@/components/base/IconButton'
import { Touchable } from '@/components/base/Touchable'
import { GlassSurface } from '@/components/overlays/GlassSurface'
import { theme, type ThemeColor } from '@/constants/theme'
import { DASH } from '@/helpers/format'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { MapSheetTitle } from '@/modules/map-points/components/MapSheet'
import {
  getMapTargetDisplayTitle,
  MapPathFacts,
  MapTargetIdentityIcon,
} from '@/modules/map-points/components/mapTargetSheetChrome'
import type { MapSelection } from '@/modules/map/lib/mapSelection'

const EXPAND_DISTANCE = 92
const MAX_DRAG_EXPANSION = 56
const DRAG_RESISTANCE_DISTANCE = 84
const OPEN_THRESHOLD = 30

const COMPACT_EXITING = new Keyframe({
  0: { opacity: 1, transform: [{ translateY: 0 }] },
  100: { opacity: 0, transform: [{ translateY: -14 }] },
}).duration(120)

export function ActiveNavigationSheet({
  target,
  bottom,
  remainingDistanceMeters,
  durationSeconds,
  targetColor,
  onOpen,
  onCancel,
}: {
  target: MapSelection
  bottom: number
  remainingDistanceMeters: number | null
  durationSeconds: number
  targetColor: ThemeColor
  onOpen: () => void
  onCancel: () => void
}) {
  const { formatDistance } = useFormat()
  const neutral = useResolvedNeutralColors()
  const expansion = useSharedValue(0)
  const animatedContainerStyle = useAnimatedStyle(() => ({
    height: 82 + expansion.value,
    opacity: interpolate(expansion.value, [0, EXPAND_DISTANCE], [0.9, 1], 'clamp'),
  }))
  const expandGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY(-8)
        .failOffsetX([-24, 24])
        .onUpdate((event) => {
          const pull = Math.max(0, -event.translationY)
          expansion.value = MAX_DRAG_EXPANSION * (1 - Math.exp(-pull / DRAG_RESISTANCE_DISTANCE))
        })
        .onEnd((event) => {
          const shouldOpen = expansion.value >= OPEN_THRESHOLD || event.velocityY < -500
          if (shouldOpen) {
            expansion.value = withTiming(EXPAND_DISTANCE, { duration: 100 })
            scheduleOnRN(onOpen)
            return
          }
          expansion.value = withSpring(0, { damping: 16, stiffness: 190, mass: 0.72 })
        }),
    [expansion, onOpen],
  )

  return (
    <GestureDetector gesture={expandGesture}>
      <Animated.View exiting={COMPACT_EXITING} style={[styles.wrap, { bottom }]}>
        <View style={[styles.grabber, { backgroundColor: neutral.textSecondary }]} />
        <GlassSurface style={[styles.sheet, animatedContainerStyle]}>
          <Touchable
            feedback="none"
            accessibilityLabel="Open active navigation"
            onPress={onOpen}
            style={styles.content}
          >
            <MapTargetIdentityIcon target={target} fallbackColor={targetColor} />
            <View style={styles.titleBlock}>
              <MapSheetTitle>{getMapTargetDisplayTitle(target)}</MapSheetTitle>
              <MapPathFacts
                distance={
                  remainingDistanceMeters != null ? formatDistance(remainingDistanceMeters) : DASH
                }
                durationSeconds={durationSeconds}
                color={theme.palette.purple.light}
              />
            </View>
          </Touchable>
          <IconButton
            icon={XIcon}
            size="md"
            destructive
            accessibilityLabel="Cancel navigation"
            onPress={onCancel}
            style={styles.cancel}
          />
        </GlassSurface>
      </Animated.View>
    </GestureDetector>
  )
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 45,
    gap: 7,
    alignItems: 'center',
  },
  grabber: {
    width: 42,
    height: 4,
    borderRadius: 2,
  },
  sheet: {
    width: '100%',
  },
  content: {
    height: 82,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
    paddingRight: 76,
  },
  titleBlock: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  cancel: {
    position: 'absolute',
    top: 15,
    right: 14,
  },
})
