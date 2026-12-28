import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { type LayoutChangeEvent, StyleSheet, View } from 'react-native'
import { InlineError } from '@/components/base/InlineError'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  Easing,
  ReduceMotion,
  useDerivedValue,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import {
  createTiltPresentationOwner,
  TILT_CENTER,
  idleTiltPresentation,
  sampleTiltPresentation,
  type TiltPresentation,
} from '@/modules/board/lib/remoteTiltPresentation'
import {
  TILT_PAD_HEIGHT,
  TiltPanelFooter,
  TiltPanelReadout,
} from '@/modules/board/components/TiltPanelParts'
import { useDoubleTapReset } from '@/modules/board/hooks/useDoubleTapReset'
import { formatTiltReturn, type TiltReturnScale } from '@/modules/board/lib/tiltReturnScale'
import { createTiltCommands } from '@/modules/board/lib/remoteTiltCommands'
import {
  formatTiltAngle,
  formatTiltDuration,
  type TiltAngleScale,
} from '@/modules/board/lib/tiltReadout'
import { tiltPercent } from '@/modules/board/lib/tiltStick'
import type { RemoteTiltState } from 'vescape-core'

const TILT_MAX = 255
const PAD_HEIGHT = TILT_PAD_HEIGHT
const THUMB_RADIUS = 14
const LOCK_BAND = 32
const REST_Y = PAD_HEIGHT - THUMB_RADIUS
const TAP_SLOP_PX = 8
const TAP_HOLD_MS = 200
const DISTANCE_STEP_MS = 100
const TILT_MARKS = [-50, 50] as const
const TILT_LABELS = [-50, 0, 50] as const

function yForReturn(fraction: number) {
  'worklet'
  return PAD_HEIGHT - Math.sqrt(Math.min(1, Math.max(0, fraction))) * (PAD_HEIGHT - LOCK_BAND)
}

function returnFractionForY(y: number) {
  'worklet'
  return ((PAD_HEIGHT - y) / (PAD_HEIGHT - LOCK_BAND)) ** 2
}

function returnY({ durationMs, distance }: TiltPresentation, { kind, max }: TiltReturnScale) {
  const fraction = distance
    ? distance.remainingM / (kind === 'distance' ? max : distance.totalM)
    : kind === 'time'
      ? durationMs / max
      : 1
  return Math.min(REST_Y, yForReturn(fraction))
}

function xFractionForTilt(percent: number) {
  return (TILT_CENTER + (percent / 100) * (TILT_MAX - TILT_CENTER)) / TILT_MAX
}

interface RemoteTiltPadProps {
  disabled?: boolean
  connected?: boolean
  readOnly?: boolean
  readOnlyLabel?: string
  angleScale: TiltAngleScale
  returnScale: TiltReturnScale
  readState: () => Promise<RemoteTiltState | null>
  onChange: (value: number) => Promise<boolean>
  onRelease: (value: number, returnAmount: number) => Promise<boolean>
  onLock: (value: number) => Promise<boolean>
  onCancel: () => Promise<boolean>
}

export function RemoteTiltPad({
  disabled = false,
  connected = true,
  readOnly = false,
  readOnlyLabel,
  angleScale,
  returnScale,
  readState,
  onChange,
  onRelease,
  onLock,
  onCancel,
}: RemoteTiltPadProps) {
  const owner = useMemo(createTiltPresentationOwner, [])
  const alive = useRef(true)
  const [error, setError] = useState<string | null>(null)
  const [active, setActive] = useState(false)
  const commands = useMemo(
    () =>
      createTiltCommands(() => {
        if (alive.current) setError('Tilt command failed. Check board connection.')
      }),
    [],
  )
  const presentation = useSharedValue<TiltPresentation>(idleTiltPresentation)
  const progress = useSharedValue(0)
  const width = useSharedValue(0)
  const tracking = useSharedValue(false)
  const pressing = useSharedValue(false)
  const pressedAt = useSharedValue(-1)
  const startX = useSharedValue(0)
  const startY = useSharedValue(0)
  const fingerX = useSharedValue(0)
  const fingerY = useSharedValue(REST_Y)
  const fromY = useSharedValue(REST_Y)
  const lastSentAt = useSharedValue(0)
  const lastSentValue = useSharedValue(-1)

  const apply = useCallback(
    (next: TiltPresentation | null, preservePosition = false) => {
      if (!next || !alive.current || tracking.value) return
      const current = sampleTiltPresentation(presentation.value, progress.value)
      const y =
        presentation.value.phase === 'decaying'
          ? fromY.value + (REST_Y - fromY.value) * progress.value
          : fromY.value
      const ridingOn = presentation.value.distance != null && next.distance != null
      presentation.value =
        preservePosition && next.phase === 'decaying' ? { ...next, value: current.value } : next
      const nextY =
        preservePosition && (next.phase === 'decaying' || next.phase === 'locked')
          ? y
          : next.phase === 'locked'
            ? LOCK_BAND / 2
            : next.phase === 'decaying'
              ? returnY(next, returnScale)
              : REST_Y
      fromY.value = ridingOn
        ? withTiming(nextY, { duration: DISTANCE_STEP_MS, easing: Easing.linear })
        : nextY
      progress.value = 0
      if (next.phase === 'decaying' && !next.distance)
        progress.value = withDelay(
          next.delayMs,
          withTiming(1, {
            duration: next.durationMs,
            easing: Easing.linear,
            reduceMotion: ReduceMotion.Never,
          }),
          ReduceMotion.Never,
        )
      setActive(next.phase !== 'idle')
    },
    [fromY, presentation, progress, returnScale, tracking],
  )

  useEffect(() => {
    alive.current = true
    let disposed = false
    let reading = false
    const refresh = async () => {
      const token = owner.readToken()
      if (reading || disposed || !connected || token === null) return
      reading = true
      try {
        const state = await readState()
        if (!disposed) apply(owner.refresh(state, token))
      } catch {
        if (!disposed && owner.readToken() === token) setError('Cannot refresh tilt state.')
      } finally {
        reading = false
      }
    }
    void refresh()
    const timer = setInterval(() => {
      void refresh()
    }, 100)
    return () => {
      disposed = true
      alive.current = false
      owner.invalidate()
      if (tracking.value) {
        tracking.value = false
        void commands(onCancel)
      }
      clearInterval(timer)
    }
  }, [apply, commands, connected, onCancel, owner, readState, tracking])

  const hold = useCallback(
    (value: number) => {
      void commands(() => onChange(value), true)
    },
    [commands, onChange],
  )

  const finish = useCallback(
    async (value: number, returnAmount: number, locked: boolean, cancel: boolean) => {
      const token = owner.pending()
      const accepted = await commands(() =>
        cancel ? onCancel() : locked ? onLock(value) : onRelease(value, returnAmount),
      )
      try {
        const state = await readState()
        if (alive.current) apply(owner.accept(token, state), accepted)
      } catch {
        if (alive.current && owner.fail(token)) {
          setError('Cannot refresh tilt state.')
        }
      }
    },
    [apply, commands, onCancel, onLock, onRelease, owner, readState],
  )

  const cancel = useCallback(() => {
    tracking.value = false
    void finish(TILT_CENTER, 0, false, true)
  }, [finish, tracking])

  useEffect(() => {
    if (!connected) {
      commands.clear()
      tracking.value = false
      owner.invalidate()
      apply(idleTiltPresentation)
    } else if ((disabled || readOnly) && tracking.value) cancel()
  }, [apply, cancel, commands, connected, disabled, owner, readOnly, tracking])

  const {
    armed: resetArmed,
    tap,
    disarm,
  } = useDoubleTapReset({ enabled: !disabled && !readOnly && active, onReset: cancel })

  const begin = useCallback(() => {
    disarm()
    owner.begin()
    setError(null)
    setActive(true)
  }, [disarm, owner])

  const startTracking = useCallback(() => {
    'worklet'
    tracking.value = true
    progress.value = 0
    lastSentValue.value = -1
    lastSentAt.value = 0
    scheduleOnRN(begin)
  }, [begin, lastSentAt, lastSentValue, progress, tracking])

  useFrameCallback(({ timestamp }) => {
    if (!pressing.value || width.value <= 0) return
    if (!tracking.value) {
      if (pressedAt.value < 0) pressedAt.set(timestamp)
      if (timestamp - pressedAt.value >= TAP_HOLD_MS) startTracking()
      return
    }
    if (timestamp - lastSentAt.value < 100) return
    const value = Math.round((fingerX.value / width.value) * TILT_MAX)
    lastSentAt.value = timestamp
    if (value === lastSentValue.value) return
    lastSentValue.value = value
    scheduleOnRN(hold, value)
  })

  const gesture = useMemo(() => {
    const follow = (touch: { x: number; y: number }) => {
      'worklet'
      fingerX.value = Math.min(width.value, Math.max(0, touch.x))
      fingerY.value = Math.min(PAD_HEIGHT, Math.max(0, touch.y))
    }
    return Gesture.Pan()
      .enabled(!disabled && !readOnly)
      .maxPointers(1)
      .manualActivation(true)
      .onTouchesDown((event, manager) => {
        const touch = event.changedTouches[0]
        if (event.numberOfTouches !== 1 || !touch) return
        startX.set(touch.x)
        startY.set(touch.y)
        pressedAt.set(-1)
        pressing.set(true)
        follow(touch)
        manager.activate()
      })
      .onTouchesMove((event) => {
        const touch = event.changedTouches[0]
        if (!touch || !pressing.value) return
        follow(touch)
        if (
          !tracking.value &&
          Math.hypot(touch.x - startX.value, touch.y - startY.value) >= TAP_SLOP_PX
        )
          startTracking()
      })
      .onFinalize((_event, success) => {
        if (!pressing.value) return
        pressing.set(false)
        if (!tracking.value) {
          if (success) scheduleOnRN(tap)
          return
        }
        if (width.value <= 0) return
        const value = Math.round((fingerX.value / width.value) * TILT_MAX)
        const locked = fingerY.value <= LOCK_BAND
        const returnAmount = Math.round(returnFractionForY(fingerY.value) * returnScale.max)
        tracking.value = false
        fromY.value = fingerY.value
        presentation.value = { value, delayMs: 0, durationMs: 0, phase: 'pending' }
        progress.value = 0
        scheduleOnRN(finish, value, returnAmount, locked, !success)
      })
  }, [
    disabled,
    fingerX,
    fingerY,
    finish,
    fromY,
    presentation,
    pressedAt,
    pressing,
    progress,
    readOnly,
    returnScale,
    startTracking,
    startX,
    startY,
    tap,
    tracking,
    width,
  ])

  const thumbStyle = useAnimatedStyle(() => {
    const sample = sampleTiltPresentation(presentation.value, progress.value)
    return {
      transform: [
        { translateX: tracking.value ? fingerX.value : (sample.value / TILT_MAX) * width.value },
        {
          translateY: tracking.value
            ? fingerY.value
            : presentation.value.phase === 'decaying'
              ? fromY.value + (REST_Y - fromY.value) * progress.value
              : fromY.value,
        },
      ],
    }
  })
  const valueText = useDerivedValue(() => {
    const value =
      tracking.value && width.value > 0
        ? (fingerX.value / width.value) * TILT_MAX
        : sampleTiltPresentation(presentation.value, progress.value).value
    return formatTiltAngle(tiltPercent(value), angleScale)
  })
  const timeText = useDerivedValue(() => {
    const sample = sampleTiltPresentation(presentation.value, progress.value)
    const text = tracking.value
      ? fingerY.value <= LOCK_BAND
        ? 'release to lock'
        : `ease ${formatTiltReturn(returnFractionForY(fingerY.value) * returnScale.max, returnScale)}`
      : presentation.value.phase === 'pending'
        ? 'Applying…'
        : presentation.value.phase === 'locked'
          ? 'LOCKED ∞'
          : presentation.value.distance
            ? `RETURNING ${formatTiltReturn(presentation.value.distance.remainingM, { kind: 'distance', distanceUnit: returnScale.distanceUnit })}`
            : presentation.value.phase === 'decaying' && progress.value < 1
              ? `RETURNING ${formatTiltDuration(sample.remainingMs)}`
              : presentation.value.phase === 'holding'
                ? 'ACTIVE'
                : ''
    return text
  })
  const onLayout = (event: LayoutChangeEvent) => {
    width.value = event.nativeEvent.layout.width
  }

  return (
    <View>
      <TiltPanelReadout value={valueText} detail={timeText} />
      <GestureDetector gesture={gesture}>
        <View
          onLayout={onLayout}
          style={[styles.pad, disabled && styles.padDisabled]}
          collapsable={false}
        >
          {TILT_MARKS.map((percent) => (
            <View
              key={`v${percent}`}
              pointerEvents="none"
              style={[styles.gridLineV, { left: `${xFractionForTilt(percent) * 100}%` }]}
            />
          ))}
          <View pointerEvents="none" style={[styles.gridLineV, styles.centerLine]} />
          {TILT_LABELS.map((percent) => (
            <Text
              key={`vl${percent}`}
              pointerEvents="none"
              style={[
                styles.tiltLabel,
                percent === 0 && styles.zeroTiltLabel,
                { left: `${xFractionForTilt(percent) * 100}%` },
              ]}
            >
              {formatTiltAngle(percent, angleScale)}
            </Text>
          ))}
          {returnScale.marks.map((mark) => (
            <View
              key={`h${mark}`}
              pointerEvents="none"
              style={[styles.gridLineH, { top: yForReturn(mark / returnScale.max) }]}
            >
              <Text style={styles.gridLabel}>{formatTiltReturn(mark, returnScale)}</Text>
            </View>
          ))}
          <View pointerEvents="none" style={styles.lockBand}>
            <Text style={styles.lockBandText}>lock</Text>
          </View>
          <Text pointerEvents="none" style={[styles.axisLabel, styles.axisTop]}>
            {formatTiltReturn(returnScale.max, returnScale)}
          </Text>
          <Animated.View
            pointerEvents="none"
            style={[styles.thumb, !active && styles.thumbRest, thumbStyle]}
          />
        </View>
      </GestureDetector>
      <InlineError message={error} />
      <TiltPanelFooter
        mode={returnScale.kind}
        readOnlyLabel={readOnly ? (readOnlyLabel ?? 'Sensor controlled') : null}
        resetArmed={resetArmed}
        canCancel={active}
        onCancel={cancel}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  pad: {
    height: PAD_HEIGHT,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.neutral.border,
    backgroundColor: theme.neutral.surfaceDeep,
    overflow: 'hidden',
  },
  padDisabled: {
    opacity: 0.4,
  },
  lockBand: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: LOCK_BAND,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
    borderBottomWidth: 1,
    borderBottomColor: theme.alpha(theme.neutral.textSecondary, 0.3),
    borderStyle: 'dashed',
  },
  lockBandText: {
    color: theme.neutral.textMuted,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 1.5,
    textTransform: 'uppercase',
  },
  gridLineV: {
    position: 'absolute',
    top: LOCK_BAND + 16,
    bottom: 0,
    width: 1,
    marginLeft: -0.5,
    backgroundColor: theme.alpha(theme.neutral.textSecondary, 0.3),
  },
  centerLine: {
    left: '50%',
    width: 2,
    marginLeft: -1,
    backgroundColor: theme.palette.sky.color,
  },
  gridLineH: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: theme.alpha(theme.neutral.textSecondary, 0.3),
  },
  gridLabel: {
    position: 'absolute',
    right: 6,
    top: 2,
    color: theme.neutral.textDim,
    fontSize: 9,
    fontWeight: '600',
  },
  tiltLabel: {
    position: 'absolute',
    top: LOCK_BAND + 3,
    width: 40,
    marginLeft: -20,
    textAlign: 'center',
    color: theme.neutral.textDim,
    fontSize: 9,
    fontWeight: '600',
  },
  zeroTiltLabel: {
    color: theme.palette.sky.text,
    fontWeight: '800',
  },
  axisLabel: {
    position: 'absolute',
    color: theme.neutral.textDim,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.5,
  },
  axisTop: {
    top: LOCK_BAND + 4,
    right: 6,
  },
  thumb: {
    position: 'absolute',
    left: -THUMB_RADIUS,
    top: -THUMB_RADIUS,
    width: THUMB_RADIUS * 2,
    height: THUMB_RADIUS * 2,
    borderRadius: 999,
    backgroundColor: theme.palette.sky.color,
    borderWidth: 2,
    borderColor: theme.neutral.textPrimary,
  },
  thumbRest: {
    backgroundColor: theme.neutral.textMuted,
    borderColor: theme.neutral.border,
  },
})
