import { useMemo } from 'react'
import { StyleSheet, View } from 'react-native'
import { Canvas, Text as SkiaText } from '@shopify/react-native-skia'
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated'
import { Text } from '@/components/base/Text'
import { useSkiaFont } from '@/hooks/useSkiaFont'
import {
  PUBLIC_RIDE_DURATIONS,
  publicRideDurationLabel,
} from '@/modules/ride-together/lib/publicRide'

export const HOUR_TITLES = ['Off', ...PUBLIC_RIDE_DURATIONS.map(publicRideDurationLabel), 'Always']
export const HOUR_DESCRIPTIONS = [
  'Your location is hidden',
  ...PUBLIC_RIDE_DURATIONS.map((hours) =>
    hours >= 48
      ? `Visible for ${hours / 24} days`
      : `Visible for ${hours} ${hours === 1 ? 'hour' : 'hours'}`,
  ),
  'No sharing time limit',
]
const TIME_PREFIX = 'Visible for '
const END_PREFIX = 'Visible until '
export interface PublicRideReadoutState {
  sector: number
  title: string
  description: string
  rotation: number
  timed: boolean
  stop: number
}

export interface PublicRideRunningTimer {
  hours: number
  left: string
  end: string
}

interface ReadoutParts {
  base: string
  value: string
  unit: string
}

export function PublicRideReadout({
  readout,
  description = false,
  running = null,
  presetEnds = null,
  notice = null,
  dragging,
  accent,
  muted,
}: {
  readout: SharedValue<PublicRideReadoutState>
  description?: boolean
  running?: PublicRideRunningTimer | null
  presetEnds?: readonly string[] | null
  notice?: string | null
  dragging?: SharedValue<boolean>
  accent: string
  muted: string
}) {
  'use no memo'
  const height = description ? 22 : 16
  const font = useSkiaFont(description ? '600' : '700', description ? 16 : 12)
  const canvasSize = useSharedValue({ width: 0, height })
  const left = running?.left ?? null
  const end = running?.end ?? null
  const runningStop = running ? PUBLIC_RIDE_DURATIONS.indexOf(running.hours) + 1 : -1
  const showNotice = description && !!notice
  const layout = useMemo(() => {
    if (!font) return null
    const strings = description
      ? [
          ...HOUR_DESCRIPTIONS,
          TIME_PREFIX,
          END_PREFIX,
          ' hour',
          ' hours',
          ' days',
          ...PUBLIC_RIDE_DURATIONS.map((hours) => String(hours >= 48 ? hours / 24 : hours)),
          ...(end ? [end] : []),
          ...(presetEnds ?? []),
        ]
      : [...HOUR_TITLES, 'Timer', ...(left ? [left] : [])]
    const measure = (text: string) =>
      font.getGlyphWidths(font.getGlyphIDs(text)).reduce((sum, width) => sum + width, 0)
    const { ascent, descent } = font.getMetrics()
    return {
      widths: Object.fromEntries(strings.map((text) => [text, measure(text)])),
      baseline: height / 2 - (ascent + descent) / 2,
    }
  }, [font, description, height, left, end, presetEnds])
  const parts = useDerivedValue<ReadoutParts>(() => {
    const state = readout.get()
    const atRest = state.timed && !dragging?.get() && state.stop === runningStop
    if (!description) {
      return { base: atRest && left ? left : state.title, value: '', unit: '' }
    }
    if (!state.timed) return { base: state.description, value: '', unit: '' }
    if (atRest && end) return { base: END_PREFIX, value: end, unit: '' }
    const presetEnd = presetEnds?.[state.stop - 1]
    if (presetEnd) return { base: END_PREFIX, value: presetEnd, unit: '' }
    const [value, unit] = state.description.slice(TIME_PREFIX.length).split(' ')
    return { base: TIME_PREFIX, value, unit: ` ${unit}` }
  })
  const noticeStyle = useAnimatedStyle(() => ({
    opacity: showNotice && !dragging?.get() ? 1 : 0,
  }))
  const canvasStyle = useAnimatedStyle(() => ({
    opacity: !showNotice || dragging?.get() ? 1 : 0,
  }))
  const width = (text: string) => {
    'worklet'
    return text ? (layout?.widths[text] ?? 0) : 0
  }
  const baseText = useDerivedValue(() => parts.get().base)
  const valueText = useDerivedValue(() => parts.get().value)
  const unitText = useDerivedValue(() => parts.get().unit)
  const x = useDerivedValue(() => {
    const { base, value, unit } = parts.get()
    return (canvasSize.get().width - width(base) - width(value) - width(unit)) / 2
  })
  const valueX = useDerivedValue(() => x.get() + width(parts.get().base))
  const unitX = useDerivedValue(() => valueX.get() + width(parts.get().value))
  const color = useDerivedValue(() => (!description && readout.get().timed ? accent : muted))
  return (
    <View
      accessible
      accessibilityLabel={
        description ? 'Selected visibility duration' : 'Selected sharing duration'
      }
      style={description ? styles.description : styles.label}
    >
      {showNotice ? (
        <Animated.View style={[styles.noticeWrap, noticeStyle]}>
          <Text variant="heading" weight="600" style={[styles.noticeText, { color: muted }]}>
            {notice}
          </Text>
        </Animated.View>
      ) : null}
      <Animated.View
        pointerEvents="none"
        style={[showNotice ? styles.noticeCanvas : undefined, canvasStyle]}
      >
        <Canvas pointerEvents="none" style={{ height }} onSize={canvasSize}>
          {font && layout ? (
            <>
              <SkiaText text={baseText} x={x} y={layout.baseline} font={font} color={color} />
              {description ? (
                <>
                  <SkiaText
                    text={valueText}
                    x={valueX}
                    y={layout.baseline}
                    font={font}
                    color={accent}
                  />
                  <SkiaText
                    text={unitText}
                    x={unitX}
                    y={layout.baseline}
                    font={font}
                    color={muted}
                  />
                </>
              ) : null}
            </>
          ) : null}
        </Canvas>
      </Animated.View>
    </View>
  )
}
const styles = StyleSheet.create({
  label: { width: 70 },
  description: { marginTop: -12, marginBottom: 2, justifyContent: 'center' },
  noticeWrap: { paddingHorizontal: 8, minHeight: 22, justifyContent: 'center' },
  noticeText: { lineHeight: 21, textAlign: 'center' },
  noticeCanvas: { position: 'absolute', left: 0, right: 0 },
})
