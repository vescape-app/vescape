import * as Haptics from 'expo-haptics'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated'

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

const STICK_TOUCH_SLOP_PX = 6
const STICK_DEADZONE_PX = 6
const STICK_FULL_PX = 36
const STICK_TRACK_HALF_PX = 30
const SEND_INTERVAL_MS = 100
const LOCAL_HOLD_MS = 1_500
const RESET_WINDOW_MS = 700
const TAP_MAX_MS = 400
const STATE_POLL_MS = 250

export function PinnedTiltControl({
  onGestureActiveChange,
}: {
  onGestureActiveChange: (active: boolean) => void
}) {
  const { boardConnected, canCommand, sensorTilt, readState, lockRemoteTilt, stopRemoteTilt } =
    useRemoteTiltControl()
  const tiltRatePercent = useSettingsStore((state) => state.wearTiltRatePercent)
  const accent = useResolvedAccentColors()
  const neutral = useResolvedNeutralColors()
  const controlColors = useResolvedControlColors()

  const canDrive = canCommand
  const canReset = canCommand && !sensorTilt.bound

  const [nativePercent, setNativePercent] = useState(0)
  const [shownPercent, setShownPercent] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [armed, setArmed] = useState(false)

  const deflectionSv = useSharedValue(0)
  const draggingSv = useSharedValue(0)

  const canDriveRef = useRef(canDrive)
  canDriveRef.current = canDrive
  const canResetRef = useRef(canReset)
  canResetRef.current = canReset
  const tiltRateRef = useRef(tiltRatePercent)
  tiltRateRef.current = tiltRatePercent
  const lockTiltRef = useRef(lockRemoteTilt)
  lockTiltRef.current = lockRemoteTilt
  const stopTiltRef = useRef(stopRemoteTilt)
  stopTiltRef.current = stopRemoteTilt
  const nativePercentRef = useRef(nativePercent)
  nativePercentRef.current = nativePercent

  const targetRef = useRef(0)
  const deflectionRef = useRef(0)
  const sentValueRef = useRef<number | null>(null)
  const localHoldUntilRef = useRef(0)
  const armedAtRef = useRef<number | null>(null)
  const armedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const touchStartYRef = useRef(0)
  const touchStartMsRef = useRef(0)
  const gestureDraggedRef = useRef(false)
  const movedRef = useRef(false)

  const clearArmed = useCallback(() => {
    armedAtRef.current = null
    setArmed(false)
    if (armedTimerRef.current != null) {
      clearTimeout(armedTimerRef.current)
      armedTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!canReset) clearArmed()
  }, [canReset, clearArmed])

  useEffect(() => clearArmed, [clearArmed])

  useEffect(() => {
    if (!boardConnected) {
      setNativePercent(0)
      if (!dragging) {
        targetRef.current = 0
        sentValueRef.current = null
        setShownPercent(0)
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
        setNativePercent(pct)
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
    clearArmed()
    if (sentValueRef.current == null) {
      targetRef.current = nativePercentRef.current
      setShownPercent(nativePercentRef.current)
    }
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
  }, [clearArmed, dragging])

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
      } else if (Math.round(targetRef.current) !== 0) {
        armedAtRef.current = nowMs
        setArmed(true)
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
        if (armedTimerRef.current != null) clearTimeout(armedTimerRef.current)
        armedTimerRef.current = setTimeout(() => {
          armedAtRef.current = null
          armedTimerRef.current = null
          setArmed(false)
        }, RESET_WINDOW_MS)
      }
    },
    [clearArmed],
  )

  const stickGesture = useMemo(
    () =>
      Gesture.Pan()
        .manualActivation(true)
        .runOnJS(true)
        .onTouchesDown((event, manager) => {
          if (!canDriveRef.current && !canResetRef.current) return
          const touch = event.changedTouches[0]
          if (!touch) return
          touchStartYRef.current = touch.y
          touchStartMsRef.current = Date.now()
          gestureDraggedRef.current = false
          manager.activate()
          onGestureActiveChange(true)
        })
        .onTouchesMove((event) => {
          if (!canDriveRef.current) return
          const touch = event.changedTouches[0]
          if (!touch) return
          const dy = touchStartYRef.current - touch.y
          if (!gestureDraggedRef.current && Math.abs(dy) >= STICK_TOUCH_SLOP_PX) {
            gestureDraggedRef.current = true
            draggingSv.value = 1
            setDragging(true)
          }
          if (gestureDraggedRef.current) {
            deflectionRef.current = dy
            deflectionSv.value = Math.max(-1, Math.min(1, dy / STICK_FULL_PX))
          }
        })
        .onFinalize(() => {
          onGestureActiveChange(false)
          if (gestureDraggedRef.current) {
            gestureDraggedRef.current = false
            deflectionRef.current = 0
            deflectionSv.value = withSpring(0, { damping: 18, stiffness: 260 })
            draggingSv.value = 0
            setDragging(false)
            return
          }
          const elapsed = Date.now() - touchStartMsRef.current
          if (elapsed <= TAP_MAX_MS) {
            handleTap(Date.now())
          }
        }),
    [deflectionSv, draggingSv, handleTap, onGestureActiveChange],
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
        testID="pinned-tilt-control"
        accessibilityLabel={`Tilt ${formatTilt(shownPercent)}`}
        style={[
          styles.tiltContainer,
          armed && { backgroundColor: accent.amber.bg, borderColor: accent.amber.border },
          !canDrive && !sensorTilt.bound && styles.disabled,
        ]}
      >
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
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'transparent',
    gap: 2,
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
