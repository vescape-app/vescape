import { useCallback, useRef, type RefObject } from 'react'
import { StyleSheet, View } from 'react-native'
import { GestureDetector } from 'react-native-gesture-handler'
import Animated, { FadeIn, FadeOut, useAnimatedStyle } from 'react-native-reanimated'

import { CountdownRing } from '@/components/base/ProgressRing'
import { Text } from '@/components/base/Text'
import { theme, type ThemeColor } from '@/constants/theme'
import {
  useResolvedAccentColors,
  useResolvedControlColors,
  useResolvedNeutralColors,
} from '@/hooks/useTheme'
import { RESET_WINDOW_MS } from '@/modules/board/hooks/useDoubleTapReset'
import { useRemoteTiltControl } from '@/modules/board/hooks/useRemoteTiltControl'
import { useTiltAngleScale } from '@/modules/board/hooks/useTiltAngleScale'
import { useTiltStick, type TiltTapHint } from '@/modules/board/hooks/useTiltStick'
import { formatTiltAngle } from '@/modules/board/lib/tiltReadout'
import { DASHBOARD_EXTENSION_HEIGHT } from './dashboardControlLayout'

const STICK_DEADZONE_PX = 6
const STICK_FULL_PX = 36
const STICK_TRACK_HALF_PX = 30
const RESET_RING_SIZE = 34

export interface PinnedTiltHint {
  kind: TiltTapHint
  centerY: number
}

export function PinnedTiltControl({
  onGestureActiveChange,
  hintAnchor,
  onTapHintChange,
}: {
  onGestureActiveChange: (active: boolean) => void
  hintAnchor: RefObject<View | null>
  onTapHintChange: (hint: PinnedTiltHint | null) => void
}) {
  const control = useRemoteTiltControl()
  const { canCommand, sensorTilt } = control
  const accent = useResolvedAccentColors()
  const neutral = useResolvedNeutralColors()
  const controlColors = useResolvedControlColors()

  const tiltRef = useRef<View>(null)
  const touchingRef = useRef(false)
  const hintDueRef = useRef<TiltTapHint | null>(null)

  const showTapHint = useCallback(
    (kind: TiltTapHint | null) => {
      hintDueRef.current = touchingRef.current ? null : kind
      if (!hintDueRef.current) {
        onTapHintChange(null)
        return
      }
      const anchor = hintAnchor.current
      if (!anchor) return
      tiltRef.current?.measureLayout(anchor, (_x, y, _width, height) => {
        if (hintDueRef.current)
          onTapHintChange({ kind: hintDueRef.current, centerY: y + height / 2 })
      })
    },
    [hintAnchor, onTapHintChange],
  )

  const handleTouchActive = useCallback(
    (active: boolean) => {
      touchingRef.current = active
      if (active) showTapHint(null)
      onGestureActiveChange(active)
    },
    [onGestureActiveChange, showTapHint],
  )

  const { gesture, shownPercent, dragging, armed, deflectionSv, draggingSv } = useTiltStick({
    control,
    deadzonePx: STICK_DEADZONE_PX,
    fullPx: STICK_FULL_PX,
    onTouchActiveChange: handleTouchActive,
    onTapHintChange: showTapHint,
  })

  const knobStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -deflectionSv.value * STICK_TRACK_HALF_PX }],
  }))

  const activeBarStyle = useAnimatedStyle(() => {
    const offset = deflectionSv.value * STICK_TRACK_HALF_PX
    const height = Math.abs(offset)
    const translateY = offset >= 0 ? -height / 2 : height / 2
    return {
      opacity: draggingSv.value,
      height,
      transform: [{ translateY }],
    }
  })

  const angle = formatTiltAngle(shownPercent, useTiltAngleScale())
  const tilted = Math.round(shownPercent) !== 0
  const readoutColor: ThemeColor = armed
    ? theme.palette.amber.color
    : !canCommand
      ? theme.neutral.textSecondary
      : tilted
        ? theme.palette.sky.color
        : theme.neutral.textPrimary
  const stickAccent = armed ? accent.amber.color : canCommand ? accent.sky.color : neutral.textDim

  return (
    <GestureDetector gesture={gesture}>
      <View
        ref={tiltRef}
        collapsable={false}
        testID="pinned-tilt-control"
        accessibilityLabel={`Tilt ${angle}`}
        accessibilityState={{ disabled: !canCommand }}
        style={[styles.tiltContainer, !canCommand && !sensorTilt.bound && styles.disabled]}
      >
        {armed && (
          <Animated.View
            pointerEvents="none"
            entering={FadeIn.duration(120)}
            exiting={FadeOut.duration(180)}
            style={[styles.armedPill, { backgroundColor: theme.alpha(accent.amber.color, 0.1) }]}
          />
        )}
        <View style={styles.tiltReadoutSlot}>
          {armed && (
            <CountdownRing
              size={RESET_RING_SIZE}
              strokeWidth={1.5}
              color={theme.palette.amber.color}
              durationMs={RESET_WINDOW_MS}
              style={styles.resetRing}
            />
          )}
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[styles.tiltReadout, { color: readoutColor }]}
          >
            {angle}
          </Text>
        </View>
        <View style={styles.tiltTrackArea}>
          <View style={[styles.tiltGuideLine, { backgroundColor: controlColors.border }]} />
          <View
            style={[
              styles.tiltCenterNotch,
              { backgroundColor: theme.alpha(neutral.textSecondary, 0.7) },
            ]}
          />
          <Animated.View
            style={[styles.tiltActiveBar, { backgroundColor: stickAccent }, activeBarStyle]}
          />
          <Animated.View
            style={[
              styles.tiltKnob,
              dragging
                ? { backgroundColor: stickAccent, borderColor: stickAccent }
                : {
                    backgroundColor: controlColors.background,
                    borderColor: stickAccent,
                  },
              knobStyle,
            ]}
          />
        </View>
      </View>
    </GestureDetector>
  )
}

const styles = StyleSheet.create({
  disabled: {
    opacity: 0.35,
  },
  tiltContainer: {
    alignSelf: 'stretch',
    alignItems: 'center',
    height: DASHBOARD_EXTENSION_HEIGHT,
    justifyContent: 'center',
    paddingTop: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'transparent',
    gap: 2,
  },
  armedPill: {
    position: 'absolute',
    top: 0,
    right: 2,
    bottom: 0,
    left: 2,
    borderRadius: 999,
  },
  tiltReadoutSlot: {
    width: RESET_RING_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resetRing: {
    position: 'absolute',
  },
  tiltReadout: {
    width: RESET_RING_SIZE - 5,
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: '700',
    textAlign: 'center',
  },
  tiltTrackArea: {
    width: 38,
    height: 76,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tiltGuideLine: {
    position: 'absolute',
    width: 2,
    height: 60,
    borderRadius: 1,
  },
  tiltCenterNotch: {
    position: 'absolute',
    width: 10,
    height: 2,
    borderRadius: 1,
  },
  tiltActiveBar: {
    position: 'absolute',
    width: 4,
    borderRadius: 2,
  },
  tiltKnob: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
  },
})
