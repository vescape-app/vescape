import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'

const LONG_BACKGROUND_MS = 30_000
const SPINNER_DELAY_MS = 350
const RESUME_WAIT_MS = 5_000

export function useMapResumeLoading(enabled: boolean) {
  const [loading, setLoading] = useState(false)
  const showTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearWait = useCallback(() => {
    if (showTimer.current != null) clearTimeout(showTimer.current)
    if (hideTimer.current != null) clearTimeout(hideTimer.current)
    showTimer.current = null
    hideTimer.current = null
  }, [])

  const settle = useCallback(() => {
    if (showTimer.current == null && hideTimer.current == null) return
    clearWait()
    setLoading(false)
  }, [clearWait])

  useEffect(() => {
    if (!enabled) {
      setLoading(false)
      return
    }

    let backgroundedAtMs: number | null = null
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        backgroundedAtMs = Date.now()
        settle()
      } else if (state === 'active' && backgroundedAtMs != null) {
        const backgroundDurationMs = Date.now() - backgroundedAtMs
        backgroundedAtMs = null
        if (backgroundDurationMs < LONG_BACKGROUND_MS) return
        showTimer.current = setTimeout(() => setLoading(true), SPINNER_DELAY_MS)
        hideTimer.current = setTimeout(settle, RESUME_WAIT_MS)
      }
    })
    return () => {
      subscription.remove()
      clearWait()
    }
  }, [clearWait, enabled, settle])

  return { loading: enabled && loading, settle }
}
