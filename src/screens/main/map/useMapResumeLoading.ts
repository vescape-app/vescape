import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'

const LONG_BACKGROUND_MS = 30_000
const OBSERVE_RESUME_MS = 5_000

export function useMapResumeLoading(enabled: boolean) {
  const [phase, setPhase] = useState<'idle' | 'observing' | 'loading'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearWait = useCallback(() => {
    if (timer.current != null) clearTimeout(timer.current)
    timer.current = null
  }, [])

  const settle = useCallback(() => {
    if (timer.current == null) return
    clearWait()
    setPhase('idle')
  }, [clearWait])

  const markPartialFrame = useCallback(() => {
    if (timer.current != null) setPhase('loading')
  }, [])

  useEffect(() => {
    if (!enabled) {
      setPhase('idle')
      return
    }

    let backgroundedAtMs: number | null = null
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        settle()
        backgroundedAtMs = Date.now()
      } else if (state === 'active' && backgroundedAtMs != null) {
        const backgroundDurationMs = Date.now() - backgroundedAtMs
        backgroundedAtMs = null
        if (backgroundDurationMs < LONG_BACKGROUND_MS) return
        setPhase('observing')
        timer.current = setTimeout(settle, OBSERVE_RESUME_MS)
      }
    })
    return () => {
      subscription.remove()
      clearWait()
    }
  }, [clearWait, enabled, settle])

  const observing = enabled && phase !== 'idle'
  return {
    loading: observing && phase === 'loading',
    onPartialFrame: observing ? markPartialFrame : undefined,
    onFullFrame: observing ? settle : undefined,
    settle,
  }
}
