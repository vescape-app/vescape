import * as Haptics from 'expo-haptics'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react'
import { StyleSheet, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'

import { Text } from '@/components/base/Text'
import { theme, type ThemeColor } from '@/constants/theme'
import {
  useResolvedAccentColors,
  useResolvedControlColors,
  useResolvedNeutralColors,
} from '@/hooks/useTheme'
import { useRemoteTiltControl } from '@/modules/board/hooks/useRemoteTiltControl'
import { TILT_CENTER } from '@/modules/board/lib/remoteTiltPresentation'
import {
  formatTilt,
  integrateTilt,
  stickRatePercentPerSecond,
  tiltNotch,
  tiltPercent,
  tiltValue,
} from '@/modules/board/lib/tiltStick'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import { DASHBOARD_EXTENSION_HEIGHT } from './dashboardControlLayout'

const STICK_TOUCH_SLOP_PX = 6
const STICK_DEADZONE_PX = 6
const STICK_FULL_PX = 36
const STICK_TRACK_HALF_PX = 30
const SEND_INTERVAL_MS = 100
const LOCAL_HOLD_MS = 1_500
const RESET_WINDOW_MS = 700
const RESET_HINT_VISIBLE_MS = 1_600
const TAP_MAX_MS = 400
const STATE_POLL_MS = 250

export function PinnedTiltControl({
  onGestureActiveChange,
  hintAnchor,
  onResetHintChange,
}: {
  onGestureActiveChange: (active: boolean) => void
  hintAnchor: RefObject<View | null>
  onResetHintChange: (centerY: number | null) => void
}) {
  const { boardConnected, canCommand, sensorTilt, readState, lockRemoteTilt, stopRemoteTilt } =
    useRemoteTiltControl()
  const tiltRatePercent = useSettingsStore((state) => state.wearTiltRatePercent)
  const accent = useResolvedAccentColors()
  const neutral = useResolvedNeutralColors()
  const controlColors = useResolvedControlColors()

  const canDrive = canCommand
  const canReset = canCommand && !sensorTilt.bound

  const [shownPercent, setShownPercent] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [armed, setArmed] = useState(false)
  const tiltRef = useRef<View>(null)

  if (armed && !canReset) setArmed(false)
  if (!boardConnected && !dragging && shownPercent !== 0) setShownPercent(0)

  const deflectionSv = useSharedValue(0)
  const draggingSv = useSharedValue(0)

  const canDriveRef = useRef(canDrive)
  const canResetRef = useRef(canReset)
  const tiltRateRef = useRef(tiltRatePercent)
  const lockTiltRef = useRef(lockRemoteTilt)
  const stopTiltRef = useRef(stopRemoteTilt)
  useLayoutEffect(() => {
    canDriveRef.current = canDrive
    canResetRef.current = canReset
    tiltRateRef.current = tiltRatePercent
    lockTiltRef.current = lockRemoteTilt
    stopTiltRef.current = stopRemoteTilt
  }, [canDrive, canReset, lockRemoteTilt, stopRemoteTilt, tiltRatePercent])
  const nativePercentRef = useRef(0)

  const targetRef = useRef(0)
  const deflectionRef = useRef(0)
  const sentValueRef = useRef<number | null>(null)
  const localHoldUntilRef = useRef(0)
  const armedAtRef = useRef<number | null>(null)
  const armedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const touchStartYRef = useRef(0)
  const touchStartMsRef = useRef<number | null>(null)
  const gestureDraggedRef = useRef(false)
  const movedRef = useRef(false)

  const cancelArmedTimer = useCallback(() => {
    armedAtRef.current = null
    onResetHintChange(null)
    if (armedTimerRef.current != null) {
      clearTimeout(armedTimerRef.current)
      armedTimerRef.current = null
    }
  }, [onResetHintChange])

  const clearArmed = useCallback(() => {
    cancelArmedTimer()
    setArmed(false)
  }, [cancelArmedTimer])

  useEffect(() => {
    if (!canReset) cancelArmedTimer()
  }, [canReset, cancelArmedTimer])

  useEffect(() => cancelArmedTimer, [cancelArmedTimer])

  useEffect(() => {
    if (!boardConnected) {
      nativePercentRef.current = 0
      if (!dragging) {
        targetRef.current = 0
        sentValueRef.current = null
      }
      return
    }
    let disposed = false
    const poll = async () => {
      try {
        const state = await readState()
        if (disposed) return
        const value = state?.value ?? TILT_CENTER
        const pct = tiltPercent(value)
        nativePercentRef.current = pct
        if (!dragging) {
          const now = Date.now()
          if (
            sentValueRef.current == null ||
            value === sentValueRef.current ||
            now >= localHoldUntilRef.current
          ) {
            sentValueRef.current = null
            targetRef.current = pct
            setShownPercent(pct)
          }
        }
      } catch {
        // intentional-suppression: native state read retry happens on next poll tick
      }
    }
    void poll()
    const timer = setInterval(() => {
      void poll()
    }, STATE_POLL_MS)
    return () => {
      disposed = true
      clearInterval(timer)
    }
  }, [boardConnected, dragging, readState])

  useEffect(() => {
    if (!dragging) return
    sentValueRef.current = null
    movedRef.current = false

    let rafId = 0
    let lastFrameMs = performance.now()
    let lastSentMs = 0
    let notch = tiltNotch(targetRef.current)

    const tick = (now: number) => {
      const elapsedMs = now - lastFrameMs
      lastFrameMs = now
      const rate = stickRatePercentPerSecond(
        deflectionRef.current,
        STICK_DEADZONE_PX,
        STICK_FULL_PX,
        tiltRateRef.current,
      )
      const next = integrateTilt(targetRef.current, rate, elapsedMs)
      if (next !== targetRef.current) {
        const hitLimit = Math.abs(next) === 100 && Math.abs(targetRef.current) !== 100
        targetRef.current = next
        movedRef.current = true
        setShownPercent(next)
        const nextNotch = tiltNotch(next)
        if (hitLimit) {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
        } else if (nextNotch !== notch) {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
        }
        notch = nextNotch
        const value = tiltValue(next)
        if (value !== sentValueRef.current && now - lastSentMs >= SEND_INTERVAL_MS) {
          void lockTiltRef.current(value)
          sentValueRef.current = value
          localHoldUntilRef.current = Date.now() + LOCAL_HOLD_MS
          lastSentMs = now
        }
      }
      rafId = requestAnimationFrame(tick)
    }

    rafId = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(rafId)
      const value = tiltValue(targetRef.current)
      if (movedRef.current && canDriveRef.current && value !== sentValueRef.current) {
        void lockTiltRef.current(value)
        sentValueRef.current = value
        localHoldUntilRef.current = Date.now() + LOCAL_HOLD_MS
      }
    }
  }, [dragging])

  const handleTap = useCallback(
    (nowMs: number) => {
      if (!canResetRef.current) return
      const armedAt = armedAtRef.current
      if (armedAt != null && nowMs - armedAt <= RESET_WINDOW_MS) {
        clearArmed()
        targetRef.current = 0
        sentValueRef.current = TILT_CENTER
        localHoldUntilRef.current = Date.now() + LOCAL_HOLD_MS
        setShownPercent(0)
        void stopTiltRef.current()
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
      } else {
        armedAtRef.current = nowMs
        setArmed(true)
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
        if (armedTimerRef.current != null) clearTimeout(armedTimerRef.current)
        armedTimerRef.current = setTimeout(() => {
          const anchor = hintAnchor.current
          if (anchor && touchStartMsRef.current == null) {
            tiltRef.current?.measureLayout(anchor, (_x, y, _width, height) => {
              if (armedAtRef.current === nowMs && touchStartMsRef.current == null) {
                onResetHintChange(y + height / 2)
              }
            })
          }
          armedTimerRef.current = setTimeout(clearArmed, RESET_HINT_VISIBLE_MS)
        }, RESET_WINDOW_MS)
      }
    },
    [clearArmed, hintAnchor, onResetHintChange],
  )

  const startTouch = useCallback(
    (y: number) => {
      touchStartYRef.current = y
      touchStartMsRef.current = Date.now()
      gestureDraggedRef.current = false
      onResetHintChange(null)
      onGestureActiveChange(true)
    },
    [onGestureActiveChange, onResetHintChange],
  )

  const moveTouch = useCallback(
    (y: number) => {
      if (!canDriveRef.current || touchStartMsRef.current == null) return
      const dy = touchStartYRef.current - y
      if (!gestureDraggedRef.current && Math.abs(dy) >= STICK_TOUCH_SLOP_PX) {
        gestureDraggedRef.current = true
        clearArmed()
        if (sentValueRef.current == null) {
          targetRef.current = nativePercentRef.current
          setShownPercent(nativePercentRef.current)
        }
        draggingSv.set(1)
        setDragging(true)
      }
      if (gestureDraggedRef.current) {
        deflectionRef.current = dy
        deflectionSv.set(Math.max(-1, Math.min(1, dy / STICK_FULL_PX)))
      }
    },
    [clearArmed, deflectionSv, draggingSv],
  )

  const finishTouch = useCallback(
    (completed: boolean) => {
      const touchStartMs = touchStartMsRef.current
      if (touchStartMs == null) return
      touchStartMsRef.current = null
      onGestureActiveChange(false)
      if (gestureDraggedRef.current) {
        gestureDraggedRef.current = false
        deflectionRef.current = 0
        deflectionSv.set(withSpring(0, { duration: 240, dampingRatio: 0.75 }))
        draggingSv.set(0)
        setDragging(false)
        return
      }
      const now = Date.now()
      if (completed && now - touchStartMs <= TAP_MAX_MS) handleTap(now)
    },
    [deflectionSv, draggingSv, handleTap, onGestureActiveChange],
  )

  const stickGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(canDrive || canReset)
        .maxPointers(1)
        .manualActivation(true)
        .onTouchesDown((event, manager) => {
          'worklet'
          if (event.numberOfTouches !== 1) return
          const touch = event.changedTouches[0]
          if (!touch) return
          scheduleOnRN(startTouch, touch.y)
          manager.activate()
        })
        .onTouchesMove((event) => {
          'worklet'
          const touch = event.changedTouches[0]
          if (touch) scheduleOnRN(moveTouch, touch.y)
        })
        .onFinalize((_, completed) => {
          'worklet'
          scheduleOnRN(finishTouch, completed)
        }),
    [canDrive, canReset, finishTouch, moveTouch, startTouch],
  )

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

  const tilted = Math.round(shownPercent) !== 0
  const readoutColor: ThemeColor = armed
    ? theme.palette.amber.color
    : !canDrive
      ? theme.control.textMuted
      : tilted
        ? theme.palette.sky.color
        : theme.control.text
  const stickAccent = armed ? accent.amber.color : canDrive ? accent.sky.color : neutral.textDim

  return (
    <GestureDetector gesture={stickGesture}>
      <View
        ref={tiltRef}
        collapsable={false}
        testID="pinned-tilt-control"
        accessibilityLabel={`Tilt ${formatTilt(shownPercent)}`}
        accessibilityState={{ disabled: !canDrive && !canReset }}
        style={[styles.tiltContainer, !canDrive && !sensorTilt.bound && styles.disabled]}
      >
        {armed && (
          <Animated.View
            pointerEvents="none"
            entering={FadeIn.duration(120)}
            exiting={FadeOut.duration(180)}
            style={[
              styles.armedPill,
              { backgroundColor: accent.amber.bg, borderColor: accent.amber.border },
            ]}
          />
        )}
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[styles.tiltReadout, { color: readoutColor }]}
        >
          {formatTilt(shownPercent)}
        </Text>
        <View style={styles.tiltTrackArea}>
          <View style={[styles.tiltGuideLine, { backgroundColor: controlColors.border }]} />
          <View
            style={[
              styles.tiltCenterNotch,
              { backgroundColor: theme.alpha(controlColors.textMuted, 0.7) },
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
    top: 3,
    right: 2,
    bottom: 3,
    left: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  tiltReadout: {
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
