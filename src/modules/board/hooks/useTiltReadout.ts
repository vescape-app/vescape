import { useEffect, useState } from 'react'
import { getRemoteTiltState } from 'vescape-core'

import type { ReadoutValue } from '@/components/base/Readout'
import { useTiltAngleScale } from '@/modules/board/hooks/useTiltAngleScale'
import { tiltReadout } from '@/modules/board/lib/tiltReadout'
import { useBleStore } from '@/modules/board/store/bleStore'
import { useUserPreferences } from '@/hooks/useUserPreferences'

const STATE_POLL_MS = 250

export function useTiltReadout({
  enabled = true,
}: { enabled?: boolean } = {}): ReadoutValue | null {
  const boardConnected = useBleStore((state) => state.status === 'connected')
  const scale = useTiltAngleScale()
  const { distanceUnit } = useUserPreferences()
  const [readout, setReadout] = useState<ReadoutValue | null>(null)
  const active = enabled && boardConnected

  useEffect(() => {
    if (!active) return
    let disposed = false
    const poll = async () => {
      try {
        const next = tiltReadout(await getRemoteTiltState(), scale, distanceUnit)
        if (disposed) return
        setReadout((previous) =>
          previous?.value === next?.value && previous?.caption === next?.caption ? previous : next,
        )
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
      setReadout(null)
    }
  }, [active, distanceUnit, scale])

  return readout
}
