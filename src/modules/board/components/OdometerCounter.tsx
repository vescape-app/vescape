import { Fragment, useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, {
  Easing,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'

import { Text } from '@/components/base/Text'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { rideDistanceFromMeters, rideDistanceUnit } from '@/helpers/units'
import { odometerWheelPosition } from '@/modules/board/lib/odometerWheels'

const DECIMALS = 2
const MIN_INTEGER_WHEELS = 4
const DIGIT_HEIGHT = 18
const DIGIT_WIDTH = 12
const ROLL_MS = 220
const SNAP_STEPS = 50
const STRIP_DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0]

function wheelCountFor(steps: number): number {
  'worklet'
  const whole = Math.floor(steps / 10 ** DECIMALS)
  return DECIMALS + Math.max(MIN_INTEGER_WHEELS, String(whole).length)
}

function OdometerWheel({ steps, wheel }: { steps: SharedValue<number>; wheel: number }) {
  const styles = useStyles()
  const strip = useAnimatedStyle(() => ({
    transform: [{ translateY: -odometerWheelPosition(steps.value, wheel) * DIGIT_HEIGHT }],
  }))
  const tone = wheel < DECIMALS ? 'secondary' : 'primary'
  return (
    <View style={[styles.wheel, wheel > 0 && wheel !== DECIMALS && styles.wheelDivider]}>
      <Animated.View style={strip}>
        {STRIP_DIGITS.map((digit, i) => (
          <Text key={i} variant="detail" mono weight="600" tone={tone} style={styles.digit}>
            {digit}
          </Text>
        ))}
      </Animated.View>
    </View>
  )
}

export function OdometerCounter({ meters }: { meters: SharedValue<number | null> }) {
  const { distanceUnit } = useUserPreferences()
  const styles = useStyles()
  const stepsPerMeter = rideDistanceFromMeters(10 ** DECIMALS, distanceUnit)
  const steps = useSharedValue(0)
  const shownWheelCount = useSharedValue(0)
  const [wheelCount, setWheelCount] = useState(0)

  useAnimatedReaction(
    () => (meters.value == null ? null : meters.value * stepsPerMeter),
    (next, previous) => {
      const count = next == null ? 0 : wheelCountFor(next)
      if (count !== shownWheelCount.value) {
        shownWheelCount.set(count)
        scheduleOnRN(setWheelCount, count)
      }
      if (next == null) return
      const delta = next - steps.value
      steps.set(
        previous == null || delta < 0 || delta > SNAP_STEPS
          ? next
          : withTiming(next, { duration: ROLL_MS, easing: Easing.linear }),
      )
    },
    [stepsPerMeter],
  )

  if (wheelCount === 0) return null
  const wheels = Array.from({ length: wheelCount }, (_, i) => wheelCount - 1 - i)
  return (
    <View style={styles.row} accessibilityRole="text" accessibilityLabel="Board odometer">
      <View style={styles.wheels}>
        {wheels.map((wheel) => (
          <Fragment key={wheel}>
            <OdometerWheel steps={steps} wheel={wheel} />
            {wheel === DECIMALS && (
              <Text variant="detail" mono weight="700" tone="secondary" style={styles.point}>
                .
              </Text>
            )}
          </Fragment>
        ))}
        <View pointerEvents="none" style={styles.shade} />
      </View>
      <Text variant="caption" tone="muted">
        {rideDistanceUnit(distanceUnit)}
      </Text>
    </View>
  )
}

export function SavedOdometerCounter({ meters }: { meters: number }) {
  const value = useSharedValue<number | null>(meters)
  useEffect(() => value.set(meters), [meters, value])
  return <OdometerCounter meters={value} />
}

const useStyles = createThemedStyles((t) => ({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  wheels: {
    flexDirection: 'row',
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderRadius: 4,
    borderColor: t.alpha(t.neutral.border, 0.7),
    backgroundColor: t.alpha(t.neutral.bg, 0.3),
    overflow: 'hidden',
  },
  wheel: {
    width: DIGIT_WIDTH,
    height: DIGIT_HEIGHT,
    overflow: 'hidden',
  },
  wheelDivider: {
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: t.alpha(t.neutral.border, 0.6),
  },
  shade: {
    ...StyleSheet.absoluteFill,
    experimental_backgroundImage: `linear-gradient(to bottom, ${t.alpha(t.neutral.bg, 0.85)} 0%, ${t.alpha(t.neutral.bg, 0)} 38%, ${t.alpha(t.neutral.bg, 0)} 62%, ${t.alpha(t.neutral.bg, 0.85)} 100%)`,
  },
  point: {
    width: 5,
    height: DIGIT_HEIGHT,
    lineHeight: DIGIT_HEIGHT,
    textAlign: 'center',
  },
  digit: {
    height: DIGIT_HEIGHT,
    lineHeight: DIGIT_HEIGHT,
    textAlign: 'center',
  },
}))
