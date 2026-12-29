import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Gesture } from 'react-native-gesture-handler'
import { useSharedValue, withSpring } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'

import { tripleHaptic, pressHaptic, strongHaptic } from '@/helpers/haptics'
import { useDoubleTapReset } from '@/modules/board/hooks/useDoubleTapReset'
import type { useRemoteTiltControl } from '@/modules/board/hooks/useRemoteTiltControl'
import { useTiltAngleScale } from '@/modules/board/hooks/useTiltAngleScale'
import { TILT_CENTER } from '@/modules/board/lib/remoteTiltPresentation'
import {
  isNeutralTilt,
  reachesNeutralTilt,
  settledTiltValue,
} from '@/modules/board/lib/tiltReadout'
import {
  integrateTilt,
  stickRatePercentPerSecond,
  tiltNotch,
  tiltPercent,
  tiltValue,
} from '@/modules/board/lib/tiltStick'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'

const STICK_TOUCH_SLOP_PX = 6
const SEND_INTERVAL_MS = 100
const LOCAL_HOLD_MS = 1_500
const TAP_MAX_MS = 400
const STATE_POLL_MS = 250

export type TiltTapHint = 'drag' | 'reset'

export type TiltStickControl = Pick<
  ReturnType<typeof useRemoteTiltControl>,
  'boardConnected' | 'canCommand' | 'readState' | 'lockRemoteTilt' | 'stopRemoteTilt'
>

export function useTiltStick({
  control,
  deadzonePx,
  fullPx,
  onTouchActiveChange,
  onTapHintChange,
}: {
  control: TiltStickControl
  deadzonePx: number
  fullPx: number
  onTouchActiveChange?: (active: boolean) => void
  onTapHintChange?: (hint: TiltTapHint | null) => void
}) {
  const { boardConnected, canCommand, readState, lockRemoteTilt, stopRemoteTilt } = control
  const tiltRatePercent = useSettingsStore((state) => state.wearTiltRatePercent)

  const { deadband } = useTiltAngleScale()

  const [shownPercent, setShownPercent] = useState(0)
  const [dragging, setDragging] = useState(false)

  if (!boardConnected && !dragging && shownPercent !== 0) setShownPercent(0)

  const deflectionSv = useSharedValue(0)
  const draggingSv = useSharedValue(0)

  const canCommandRef = useRef(canCommand)
  const tiltRateRef = useRef(tiltRatePercent)
  const deadbandRef = useRef(deadband)
  const lockTiltRef = useRef(lockRemoteTilt)
  const stopTiltRef = useRef(stopRemoteTilt)
  useLayoutEffect(() => {
    canCommandRef.current = canCommand
    tiltRateRef.current = tiltRatePercent
    deadbandRef.current = deadband
    lockTiltRef.current = lockRemoteTilt
    stopTiltRef.current = stopRemoteTilt
  }, [canCommand, deadband, lockRemoteTilt, stopRemoteTilt, tiltRatePercent])
  const nativePercentRef = useRef(0)

  const targetRef = useRef(0)
  const deflectionRef = useRef(0)
  const sentValueRef = useRef<number | null>(null)
  const localHoldUntilRef = useRef(0)
  const touchStartYRef = useRef(0)
  const touchStartMsRef = useRef<number | null>(null)
  const gestureDraggedRef = useRef(false)
  const movedRef = useRef(false)

  const reset = useCallback(() => {
    targetRef.current = 0
    sentValueRef.current = TILT_CENTER
    localHoldUntilRef.current = Date.now() + LOCAL_HOLD_MS
    setShownPercent(0)
    void stopTiltRef.current()
  }, [])

  const isTilted = useCallback(
    () => settledTiltValue(targetRef.current, deadbandRef.current) !== TILT_CENTER,
    [],
  )

  const showTapHint = useCallback(
    (visible: boolean) => {
      const hint = isTilted() ? 'reset' : 'drag'
      onTapHintChange?.(visible ? hint : null)
    },
    [isTilted, onTapHintChange],
  )

  const { armed, tap, disarm } = useDoubleTapReset({
    enabled: canCommand,
    canReset: isTilted,
    onReset: reset,
    onHintVisibleChange: showTapHint,
  })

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
        deadzonePx,
        fullPx,
        tiltRateRef.current,
      )
      const next = integrateTilt(targetRef.current, rate, elapsedMs)
      if (next !== targetRef.current) {
        const hitNeutral = reachesNeutralTilt(targetRef.current, next, deadbandRef.current)
        const hitLimit = Math.abs(next) === 100 && Math.abs(targetRef.current) !== 100
        targetRef.current = next
        movedRef.current = true
        setShownPercent(next)
        const nextNotch = tiltNotch(next)
        if (hitLimit) {
          strongHaptic()
        } else if (hitNeutral) {
          tripleHaptic()
        } else if (nextNotch !== notch && !isNeutralTilt(next, deadbandRef.current)) {
          pressHaptic()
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
      if (!movedRef.current || !canCommandRef.current) return
      const value = settledTiltValue(targetRef.current, deadbandRef.current)
      if (value === TILT_CENTER) {
        reset()
      } else if (value !== sentValueRef.current) {
        void lockTiltRef.current(value)
        sentValueRef.current = value
        localHoldUntilRef.current = Date.now() + LOCAL_HOLD_MS
      }
    }
  }, [deadzonePx, dragging, fullPx, reset])

  useEffect(
    () => () => {
      if (touchStartMsRef.current == null) return
      touchStartMsRef.current = null
      onTouchActiveChange?.(false)
    },
    [onTouchActiveChange],
  )

  const startTouch = useCallback(
    (y: number) => {
      touchStartYRef.current = y
      touchStartMsRef.current = Date.now()
      gestureDraggedRef.current = false
      onTouchActiveChange?.(true)
    },
    [onTouchActiveChange],
  )

  const moveTouch = useCallback(
    (y: number) => {
      if (!canCommandRef.current || touchStartMsRef.current == null) return
      const dy = touchStartYRef.current - y
      if (!gestureDraggedRef.current && Math.abs(dy) >= STICK_TOUCH_SLOP_PX) {
        gestureDraggedRef.current = true
        disarm()
        if (sentValueRef.current == null) {
          targetRef.current = nativePercentRef.current
          setShownPercent(nativePercentRef.current)
        }
        draggingSv.set(1)
        setDragging(true)
      }
      if (gestureDraggedRef.current) {
        deflectionRef.current = dy
        deflectionSv.set(Math.max(-1, Math.min(1, dy / fullPx)))
      }
    },
    [deflectionSv, disarm, draggingSv, fullPx],
  )

  const finishTouch = useCallback(
    (completed: boolean) => {
      const touchStartMs = touchStartMsRef.current
      if (touchStartMs == null) return
      touchStartMsRef.current = null
      onTouchActiveChange?.(false)
      if (gestureDraggedRef.current) {
        gestureDraggedRef.current = false
        deflectionRef.current = 0
        deflectionSv.set(withSpring(0, { duration: 240, dampingRatio: 0.75 }))
        draggingSv.set(0)
        setDragging(false)
        return
      }
      if (completed && Date.now() - touchStartMs <= TAP_MAX_MS) tap()
    },
    [deflectionSv, draggingSv, onTouchActiveChange, tap],
  )

  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(canCommand)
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
    [canCommand, finishTouch, moveTouch, startTouch],
  )

  return {
    gesture,
    shownPercent,
    dragging,
    armed: armed && settledTiltValue(shownPercent, deadband) !== TILT_CENTER,
    reset,
    deflectionSv,
    draggingSv,
  }
}
