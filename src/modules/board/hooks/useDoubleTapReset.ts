import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { tripleHaptic, pressHaptic } from '@/helpers/haptics'

export const RESET_WINDOW_MS = 1_000
const RESET_HINT_DELAY_MS = 200

export function useDoubleTapReset({
  enabled,
  canReset,
  onReset,
  onHintVisibleChange,
}: {
  enabled: boolean
  canReset?: () => boolean
  onReset: () => void
  onHintVisibleChange?: (visible: boolean) => void
}) {
  const [armed, setArmed] = useState(false)
  const enabledRef = useRef(enabled)
  useLayoutEffect(() => {
    enabledRef.current = enabled
  }, [enabled])
  const armedAtRef = useRef<number | null>(null)
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([])

  if (armed && !enabled) setArmed(false)

  const cancelTimers = useCallback(() => {
    armedAtRef.current = null
    onHintVisibleChange?.(false)
    timersRef.current.forEach(clearTimeout)
    timersRef.current = []
  }, [onHintVisibleChange])

  const disarm = useCallback(() => {
    cancelTimers()
    setArmed(false)
  }, [cancelTimers])

  useEffect(() => {
    if (!enabled) cancelTimers()
  }, [cancelTimers, enabled])

  useEffect(() => cancelTimers, [cancelTimers])

  const tap = useCallback(() => {
    if (!enabledRef.current) return
    const nowMs = Date.now()
    const armedAtMs = armedAtRef.current
    const inWindow = armedAtMs != null && nowMs - armedAtMs <= RESET_WINDOW_MS
    if (inWindow && (canReset?.() ?? true)) {
      disarm()
      onReset()
      tripleHaptic()
      return
    }
    cancelTimers()
    armedAtRef.current = nowMs
    setArmed(true)
    pressHaptic()
    timersRef.current = [
      setTimeout(() => onHintVisibleChange?.(true), RESET_HINT_DELAY_MS),
      setTimeout(disarm, RESET_WINDOW_MS),
    ]
  }, [canReset, cancelTimers, disarm, onHintVisibleChange, onReset])

  return { armed, tap, disarm }
}
