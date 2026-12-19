import { useCallback, useMemo, useRef, useState } from 'react'
import {
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import * as Haptics from 'expo-haptics'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import { scheduleOnRN } from 'react-native-worklets'

import { theme, type ThemeColor } from '@/constants/theme'
import { useResolvedColor, useResolvedNeutralColors } from '@/hooks/useTheme'

const TRACK_HEIGHT = 6
const THUMB_SIZE = 22
const TOUCH_HEIGHT = 34

function snapToStep(raw: number, min: number, max: number, step: number): number {
  const clamped = Math.min(max, Math.max(min, raw))
  if (step <= 0) return clamped
  const stepped = min + Math.round((clamped - min) / step) * step
  return Math.min(max, Math.max(min, Number(stepped.toFixed(6))))
}

function fractionOf(value: number, min: number, max: number): number {
  if (max <= min) return 0
  return Math.min(1, Math.max(0, (value - min) / (max - min)))
}

export interface SliderProps {
  value: number
  min: number
  max: number
  step?: number
  accent?: ThemeColor
  disabled?: boolean
  onChange: (value: number) => void
  onCommit?: (value: number) => void
  accessibilityLabel?: string
  testID?: string
  style?: StyleProp<ViewStyle>
}

export function Slider({
  value,
  min,
  max,
  step = 1,
  accent = theme.palette.sky.color,
  disabled = false,
  onChange,
  onCommit,
  accessibilityLabel,
  testID,
  style,
}: SliderProps) {
  const neutral = useResolvedNeutralColors()
  const accentColor = useResolvedColor(accent)
  const [trackWidth, setTrackWidth] = useState(0)
  const widthRef = useRef(0)
  const lastValueRef = useRef(value)
  lastValueRef.current = value

  const latestRef = useRef({ min, max, step, onChange, onCommit })
  latestRef.current = { min, max, step, onChange, onCommit }

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width
    widthRef.current = next
    setTrackWidth(next)
  }, [])

  const updateFromX = useCallback((x: number, commit: boolean) => {
    const width = widthRef.current
    if (width <= 0) return
    const { min: lo, max: hi, step: s, onChange: emit, onCommit: finish } = latestRef.current
    const ratio = Math.min(1, Math.max(0, x / width))
    const next = snapToStep(lo + ratio * (hi - lo), lo, hi, s)
    if (next !== lastValueRef.current) {
      lastValueRef.current = next
      void Haptics.selectionAsync()
      emit(next)
    }
    if (commit) finish?.(lastValueRef.current)
  }, [])

  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .enabled(!disabled)
      .minDistance(0)
      .activeOffsetX([-4, 4])
      .failOffsetY([-14, 14])
      .onStart((event) => {
        scheduleOnRN(updateFromX, event.x, false)
      })
      .onUpdate((event) => {
        scheduleOnRN(updateFromX, event.x, false)
      })
      .onFinalize((event, success) => {
        if (success) scheduleOnRN(updateFromX, event.x, true)
      })
    const tap = Gesture.Tap()
      .enabled(!disabled)
      .onEnd((event) => {
        scheduleOnRN(updateFromX, event.x, true)
      })
    return Gesture.Race(pan, tap)
  }, [disabled, updateFromX])

  const handleAccessibilityAction = useCallback(
    (event: { nativeEvent: { actionName: string } }) => {
      if (disabled) return
      const delta =
        event.nativeEvent.actionName === 'increment'
          ? step
          : event.nativeEvent.actionName === 'decrement'
            ? -step
            : 0
      if (delta === 0) return
      const next = snapToStep(lastValueRef.current + delta, min, max, step)
      if (next !== lastValueRef.current) {
        lastValueRef.current = next
        onChange(next)
        onCommit?.(next)
      }
    },
    [disabled, min, max, step, onChange, onCommit],
  )

  const ratio = fractionOf(value, min, max)
  const thumbLeft = Math.max(
    0,
    Math.min(Math.max(0, trackWidth - THUMB_SIZE), ratio * trackWidth - THUMB_SIZE / 2),
  )

  return (
    <GestureDetector gesture={gesture}>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={accessibilityLabel}
        accessibilityValue={{ min, max, now: value }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={handleAccessibilityAction}
        testID={testID}
        onLayout={handleLayout}
        style={[styles.touchArea, disabled && styles.disabled, style]}
      >
        <View style={[styles.track, { backgroundColor: neutral.border }]}>
          <View
            pointerEvents="none"
            style={[
              styles.fill,
              {
                left: 0,
                width: `${ratio * 100}%`,
                backgroundColor: accentColor,
              },
            ]}
          />
        </View>
        {trackWidth > 0 && (
          <View
            pointerEvents="none"
            style={[
              styles.thumb,
              {
                left: thumbLeft,
                backgroundColor: neutral.surface,
                borderColor: accentColor,
              },
            ]}
          />
        )}
      </View>
    </GestureDetector>
  )
}

export interface RangeSliderProps {
  low: number
  high: number
  min: number
  max: number
  step?: number
  minGap?: number
  accent?: ThemeColor
  disabled?: boolean
  onChange: (low: number, high: number) => void
  onCommit?: (low: number, high: number) => void
  accessibilityLabel?: string
  testID?: string
  style?: StyleProp<ViewStyle>
}

export function RangeSlider({
  low,
  high,
  min,
  max,
  step = 1,
  minGap = 1,
  accent = theme.palette.sky.color,
  disabled = false,
  onChange,
  onCommit,
  accessibilityLabel,
  testID,
  style,
}: RangeSliderProps) {
  const neutral = useResolvedNeutralColors()
  const accentColor = useResolvedColor(accent)
  const [trackWidth, setTrackWidth] = useState(0)
  const widthRef = useRef(0)
  const activeThumbRef = useRef<'low' | 'high' | null>(null)
  const pairRef = useRef({ low, high })
  pairRef.current = { low, high }

  const latestRef = useRef({ min, max, step, minGap, onChange, onCommit })
  latestRef.current = { min, max, step, minGap, onChange, onCommit }

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width
    widthRef.current = next
    setTrackWidth(next)
  }, [])

  const pickThumb = useCallback((x: number) => {
    const width = widthRef.current
    if (width <= 0) return
    const { min: lo, max: hi } = latestRef.current
    const lowX = fractionOf(pairRef.current.low, lo, hi) * width
    const highX = fractionOf(pairRef.current.high, lo, hi) * width
    const distLow = Math.abs(x - lowX)
    const distHigh = Math.abs(x - highX)
    activeThumbRef.current = distLow <= distHigh ? 'low' : 'high'
  }, [])

  const updateFromX = useCallback(
    (x: number, isBegin: boolean, commit: boolean) => {
      const width = widthRef.current
      if (width <= 0) return
      if (isBegin || activeThumbRef.current == null) pickThumb(x)
      const thumb = activeThumbRef.current
      if (!thumb) return
      const {
        min: lo,
        max: hi,
        step: s,
        minGap: gap,
        onChange: emit,
        onCommit: finish,
      } = latestRef.current
      const ratio = Math.min(1, Math.max(0, x / width))
      const snapped = snapToStep(lo + ratio * (hi - lo), lo, hi, s)
      let nextLow = pairRef.current.low
      let nextHigh = pairRef.current.high
      if (thumb === 'low') {
        nextLow = Math.max(lo, Math.min(snapped, nextHigh - gap))
      } else {
        nextHigh = Math.min(hi, Math.max(snapped, nextLow + gap))
      }
      if (nextLow !== pairRef.current.low || nextHigh !== pairRef.current.high) {
        pairRef.current = { low: nextLow, high: nextHigh }
        void Haptics.selectionAsync()
        emit(nextLow, nextHigh)
      }
      if (commit) {
        activeThumbRef.current = null
        finish?.(pairRef.current.low, pairRef.current.high)
      }
    },
    [pickThumb],
  )

  const clearThumb = useCallback(() => {
    activeThumbRef.current = null
  }, [])

  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .enabled(!disabled)
      .minDistance(0)
      .activeOffsetX([-4, 4])
      .failOffsetY([-14, 14])
      .onStart((event) => {
        scheduleOnRN(updateFromX, event.x, true, false)
      })
      .onUpdate((event) => {
        scheduleOnRN(updateFromX, event.x, false, false)
      })
      .onFinalize((event, success) => {
        if (success) scheduleOnRN(updateFromX, event.x, false, true)
        else scheduleOnRN(clearThumb)
      })
    const tap = Gesture.Tap()
      .enabled(!disabled)
      .onEnd((event) => {
        scheduleOnRN(updateFromX, event.x, true, true)
      })
    return Gesture.Race(pan, tap)
  }, [disabled, updateFromX, clearThumb])

  const lowRatio = fractionOf(low, min, max)
  const highRatio = fractionOf(high, min, max)
  const clampThumb = (ratio: number) =>
    Math.max(0, Math.min(Math.max(0, trackWidth - THUMB_SIZE), ratio * trackWidth - THUMB_SIZE / 2))

  return (
    <GestureDetector gesture={gesture}>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={accessibilityLabel}
        accessibilityValue={{ min, max, text: `${low} – ${high}` }}
        testID={testID}
        onLayout={handleLayout}
        style={[styles.touchArea, disabled && styles.disabled, style]}
      >
        <View style={[styles.track, { backgroundColor: neutral.border }]}>
          <View
            pointerEvents="none"
            style={[
              styles.fill,
              {
                left: `${lowRatio * 100}%`,
                width: `${Math.max(0, (highRatio - lowRatio) * 100)}%`,
                backgroundColor: accentColor,
              },
            ]}
          />
        </View>
        {trackWidth > 0 && (
          <>
            <View
              pointerEvents="none"
              style={[
                styles.thumb,
                {
                  left: clampThumb(lowRatio),
                  backgroundColor: neutral.surface,
                  borderColor: accentColor,
                },
              ]}
            />
            <View
              pointerEvents="none"
              style={[
                styles.thumb,
                {
                  left: clampThumb(highRatio),
                  backgroundColor: neutral.surface,
                  borderColor: accentColor,
                },
              ]}
            />
          </>
        )}
      </View>
    </GestureDetector>
  )
}

const styles = StyleSheet.create({
  touchArea: {
    height: TOUCH_HEIGHT,
    justifyContent: 'center',
  },
  disabled: {
    opacity: 0.45,
  },
  track: {
    width: '100%',
    height: TRACK_HEIGHT,
    borderRadius: TRACK_HEIGHT / 2,
    overflow: 'hidden',
  },
  fill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderRadius: TRACK_HEIGHT / 2,
  },
  thumb: {
    position: 'absolute',
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: THUMB_SIZE / 2,
    borderWidth: 2.5,
  },
})
