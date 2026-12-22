import { useEffect, useState } from 'react'
import { getRemoteTiltState } from 'vescape-core'

import type { ReadoutValue } from '@/components/base/Readout'
import { tiltReadout } from '@/modules/board/lib/tiltReadout'
import { useBleStore } from '@/modules/board/store/bleStore'
import { useBoardConfigNumber } from '@/modules/board/store/boardConfigValuesStore'

const STATE_POLL_MS = 250

export function useTiltReadout({
  enabled = true,
}: { enabled?: boolean } = {}): ReadoutValue | null {
  const boardConnected = useBleStore((state) => state.status === 'connected')
  const angleLimitDeg = useBoardConfigNumber('inputtilt_angle_limit')
  const deadband = useBoardConfigNumber('inputtilt_deadband') ?? 0
  const [readout, setReadout] = useState<ReadoutValue | null>(null)
  const active = enabled && boardConnected

  useEffect(() => {
    if (!active) return
    let disposed = false
    const poll = async () => {
      try {
        const next = tiltReadout(await getRemoteTiltState(), angleLimitDeg, deadband)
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
  }, [active, angleLimitDeg, deadband])

  return readout
}
