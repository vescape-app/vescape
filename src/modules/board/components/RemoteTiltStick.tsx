import { StyleSheet, View } from 'react-native'
import { GestureDetector } from 'react-native-gesture-handler'
import Animated, { useAnimatedStyle } from 'react-native-reanimated'

import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import { TILT_STAGE_HEIGHT, TiltPanelFooter } from '@/modules/board/components/TiltPanelParts'
import { useTiltStick, type TiltStickControl } from '@/modules/board/hooks/useTiltStick'
import { formatTiltAngle, type TiltAngleScale } from '@/modules/board/lib/tiltReadout'

const KNOB_SIZE = 28
const TRACK_HALF_PX = 96
const TRACK_GAP = 64
const DEADZONE_PX = 10

export function RemoteTiltStick({
  control,
  angleScale,
  returnCaption,
  readOnlyLabel,
}: {
  control: TiltStickControl
  angleScale: TiltAngleScale
  returnCaption: string | null
  readOnlyLabel: string | null
}) {
  const { canCommand } = control
  const { gesture, shownPercent, dragging, armed, reset, deflectionSv, draggingSv } = useTiltStick({
    control,
    deadzonePx: DEADZONE_PX,
    fullPx: TRACK_HALF_PX,
  })
  const tilted = Math.round(shownPercent) !== 0
  const angle = formatTiltAngle(shownPercent, angleScale)
  const canSteer = canCommand && readOnlyLabel == null
  const caption = dragging
    ? 'Active'
    : tilted
      ? returnCaption
        ? `Returning\n${returnCaption}`
        : 'Locked'
      : canSteer
        ? 'Drag up\nor down'
        : ''
  const knobStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -deflectionSv.value * TRACK_HALF_PX }],
  }))
  const barStyle = useAnimatedStyle(() => {
    const offset = deflectionSv.value * TRACK_HALF_PX
    return {
      opacity: draggingSv.value,
      height: Math.abs(offset),
      transform: [{ translateY: -offset / 2 }],
    }
  })
  const accent = armed ? theme.palette.amber : theme.palette.sky
  const knobColor = canCommand ? accent.color : theme.neutral.textDim

  return (
    <View>
      <GestureDetector gesture={gesture}>
        <View
          collapsable={false}
          testID="tilt-stick"
          accessibilityLabel={`Tilt ${angle}`}
          accessibilityState={{ disabled: !canCommand }}
          style={[styles.stage, !canCommand && readOnlyLabel == null && styles.stageDisabled]}
        >
          <View pointerEvents="none" style={styles.guide} />
          <View pointerEvents="none" style={styles.notch} />
          <Animated.View
            pointerEvents="none"
            style={[styles.bar, { backgroundColor: accent.color }, barStyle]}
          />
          <Animated.View
            pointerEvents="none"
            style={[
              styles.knob,
              { borderColor: knobColor },
              dragging && { backgroundColor: accent.color },
              knobStyle,
            ]}
          />
          <View pointerEvents="none" style={styles.labels}>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[styles.angle, (tilted || armed) && { color: accent.text }]}
            >
              {angle}
            </Text>
            <Text style={styles.caption}>{caption}</Text>
          </View>
        </View>
      </GestureDetector>
      <TiltPanelFooter
        mode="joystick"
        readOnlyLabel={readOnlyLabel}
        resetArmed={armed}
        canCancel={tilted}
        onCancel={reset}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  stage: {
    height: TILT_STAGE_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stageDisabled: {
    opacity: 0.4,
  },
  labels: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: TRACK_GAP,
  },
  angle: {
    flex: 1,
    textAlign: 'right',
    color: theme.neutral.textPrimary,
    fontFamily: 'monospace',
    fontSize: 30,
    fontWeight: '700',
  },
  caption: {
    flex: 1,
    color: theme.neutral.textSecondary,
    fontSize: 14,
    fontVariant: ['tabular-nums'],
  },
  guide: {
    position: 'absolute',
    width: 2,
    height: TRACK_HALF_PX * 2,
    borderRadius: 1,
    backgroundColor: theme.neutral.border,
  },
  notch: {
    position: 'absolute',
    width: KNOB_SIZE + 12,
    height: 2,
    borderRadius: 1,
    backgroundColor: theme.neutral.border,
  },
  bar: {
    position: 'absolute',
    width: 3,
    borderRadius: 1.5,
  },
  knob: {
    width: KNOB_SIZE,
    height: KNOB_SIZE,
    borderRadius: KNOB_SIZE / 2,
    borderWidth: 2,
    backgroundColor: theme.neutral.surface,
  },
})
