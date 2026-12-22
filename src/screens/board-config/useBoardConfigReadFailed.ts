import { useEffect, useState } from 'react'
import type { BoardPhase } from 'vescape-core'

import { isReadingBoardConfig } from '@/modules/board/lib/boardConfigRouteView'

const READ_GIVE_UP_MS = 25_000

export function useBoardConfigReadFailed(phase: BoardPhase, canEdit: boolean): boolean {
  const reading = isReadingBoardConfig(phase, canEdit)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!reading) return
    const timer = setTimeout(() => setFailed(true), READ_GIVE_UP_MS)
    return () => {
      clearTimeout(timer)
      setFailed(false)
    }
  }, [reading])

  return reading && failed
}
