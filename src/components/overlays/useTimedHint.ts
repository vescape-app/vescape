import { useCallback, useEffect, useRef, useState } from 'react'

import type { Hint } from '@/components/overlays/HintBubble'

const HINT_VISIBLE_MS = 1_000

export function useTimedHint() {
  const [hint, setHint] = useState<Hint | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  const showHint = useCallback((next: Hint) => {
    clearTimeout(timerRef.current)
    setHint(next)
    timerRef.current = setTimeout(() => setHint(null), HINT_VISIBLE_MS)
  }, [])

  useEffect(() => () => clearTimeout(timerRef.current), [])

  return { hint, showHint }
}
