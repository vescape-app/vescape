import { useEffect, useMemo, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { Canvas, Circle, Group, Path, Skia, useClock } from '@shopify/react-native-skia'
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated'
import type { WeatherIconSlug } from 'vescape-core'

import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import { temperatureFromC } from '@/helpers/units'
import { useResolvedColor } from '@/hooks/useTheme'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { WeatherIcon } from '@/modules/weather/components/WeatherIcon'

const PILL_WIDTH = 38
const PILL_HEIGHT = 64
const BOARD_GAP = 12
export const WEATHER_BOARD_CLEARANCE = PILL_HEIGHT + BOARD_GAP
const AnimatedPressable = Animated.createAnimatedComponent(Pressable)
const WAVE_LENGTH = 32
const WAVE_AMPLITUDE = 2
const WAVE_PERIOD_MS = Math.round((2 / 1.4) * 1000)
const FULL_WATER_SURFACE_Y = 4
const EMPTY_WATER_SURFACE_Y = PILL_HEIGHT - 4

const SNOWFLAKES = [
  { x: 7, phase: 0.05, speed: 7, drift: 1.5, radius: 0.8 },
  { x: 17, phase: 0.42, speed: 9, drift: 2.5, radius: 1.1 },
  { x: 29, phase: 0.18, speed: 6, drift: 2, radius: 0.9 },
  { x: 11, phase: 0.72, speed: 8, drift: 2, radius: 1 },
  { x: 33, phase: 0.58, speed: 10, drift: 1.5, radius: 0.7 },
  { x: 23, phase: 0.88, speed: 7, drift: 2.5, radius: 1.1 },
] as const

function Snowflake({
  clock,
  flake,
}: {
  clock: SharedValue<number>
  flake: (typeof SNOWFLAKES)[number]
}) {
  'use no memo'

  const snowColor = useResolvedColor(theme.weather.snow)
  const y = useDerivedValue(
    () =>
      ((((clock.value / 1000) * flake.speed) % PILL_HEIGHT) + flake.phase * PILL_HEIGHT) %
      PILL_HEIGHT,
  )
  const x = useDerivedValue(
    () => flake.x + Math.sin((clock.value / 1000) * 0.8 + flake.phase * Math.PI * 2) * flake.drift,
  )
  const opacity = useDerivedValue(() => Math.min(y.value / 5, (PILL_HEIGHT - y.value) / 5, 0.75))

  return <Circle cx={x} cy={y} r={flake.radius} color={snowColor} opacity={opacity} />
}

function Snowfall() {
  const clock = useClock()
  return (
    <Canvas pointerEvents="none" style={styles.weatherCanvas}>
      {SNOWFLAKES.map((flake, index) => (
        <Snowflake key={index} clock={clock} flake={flake} />
      ))}
    </Canvas>
  )
}

function RainWaterFill({ probability }: { probability: number }) {
  'use no memo'

  const waterFillColor = useResolvedColor(theme.alpha(theme.palette.sky.color, 0.12))
  const waterStrokeColor = useResolvedColor(theme.alpha(theme.palette.sky.light, 0.6))
  const shift = useSharedValue(0)
  const fill = Math.min(1, Math.max(0, probability / 100))
  const surfaceY =
    FULL_WATER_SURFACE_Y + (EMPTY_WATER_SURFACE_Y - FULL_WATER_SURFACE_Y) * (1 - fill)

  const { wavePath, waterPath } = useMemo(() => {
    const span = PILL_WIDTH + WAVE_LENGTH
    const strokeBuilder = Skia.PathBuilder.Make()
    strokeBuilder.moveTo(0, surfaceY)
    for (let x = 1; x <= span; x += 1) {
      const y = surfaceY + Math.sin((x / WAVE_LENGTH) * Math.PI * 2) * WAVE_AMPLITUDE
      strokeBuilder.lineTo(x, y)
    }
    const builtWave = strokeBuilder.build()
    const fillBuilder = Skia.PathBuilder.Make().addPath(builtWave)
    fillBuilder.lineTo(span, PILL_HEIGHT)
    fillBuilder.lineTo(0, PILL_HEIGHT)
    fillBuilder.close()
    return { wavePath: builtWave, waterPath: fillBuilder.build() }
  }, [surfaceY])

  useEffect(() => {
    shift.value = 0
    shift.value = withRepeat(
      withTiming(-WAVE_LENGTH, { duration: WAVE_PERIOD_MS, easing: Easing.linear }),
      -1,
      false,
    )
    return () => cancelAnimation(shift)
  }, [shift])

  const waveTransform = useDerivedValue(() => [{ translateX: shift.value }])

  return (
    <Canvas pointerEvents="none" style={styles.weatherCanvas}>
      <Group transform={waveTransform}>
        <Path path={waterPath} color={waterFillColor} />
        <Path path={wavePath} color={waterStrokeColor} style="stroke" strokeWidth={1.2} />
      </Group>
    </Canvas>
  )
}

export function WeatherSidePill({
  icon,
  temperatureC,
  precipProbability,
  onPress,
  boardTop,
}: {
  icon: WeatherIconSlug
  temperatureC: number
  precipProbability: number | null
  onPress?: () => void
  boardTop?: number | null
}) {
  const { temperatureUnit } = useUserPreferences()
  const displayTemp = Math.round(temperatureFromC(temperatureC, temperatureUnit))
  const [restingTop, setRestingTop] = useState<number | null>(null)
  const offset =
    boardTop == null || restingTop == null
      ? 0
      : Math.min(0, boardTop - restingTop - WEATHER_BOARD_CLEARANCE)
  const position = useAnimatedStyle(() => ({
    transform: [{ translateY: withTiming(offset, { duration: 180 }) }],
  }))
  return (
    <AnimatedPressable
      testID="weather-side-pill"
      accessibilityLabel={`Weather, ${displayTemp} degrees`}
      onPress={onPress}
      onLayout={(event) => setRestingTop(event.nativeEvent.layout.y)}
      style={[styles.pill, position]}
    >
      {precipProbability != null && precipProbability > 0 ? (
        <RainWaterFill probability={precipProbability} />
      ) : null}
      {icon === 'cloud-snow' ? <Snowfall /> : null}
      <View pointerEvents="none" style={styles.content}>
        <WeatherIcon icon={icon} size={18} color={theme.control.textMuted} weight="duotone" />
        <Text style={styles.temperature}>{displayTemp}°</Text>
        {precipProbability != null && precipProbability > 0 ? (
          <View style={styles.precipitation}>
            <Text style={styles.precipitationText}>{precipProbability}%</Text>
          </View>
        ) : null}
      </View>
    </AnimatedPressable>
  )
}

const styles = StyleSheet.create({
  pill: {
    position: 'absolute',
    zIndex: 43,
    top: '50%',
    right: 12,
    width: PILL_WIDTH,
    height: PILL_HEIGHT,
    marginTop: -32,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 4,
    borderRadius: 19,
    borderWidth: 1,
    borderColor: theme.control.border,
    backgroundColor: theme.control.background,
    overflow: 'hidden',
  },
  weatherCanvas: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 0,
  },
  content: {
    zIndex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  temperature: {
    color: theme.control.text,
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  precipitation: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 1,
  },
  precipitationText: {
    color: theme.palette.sky.color,
    fontSize: 8,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
})
