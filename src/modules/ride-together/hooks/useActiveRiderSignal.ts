import { useEffect, useState } from 'react'

import type { RideTogetherPin } from 'vescape-core'

import { type RelayClock, signalTimeLeftMs } from '@/modules/ride-together/lib/riderSignal'
import { useRideTogetherStore } from '@/modules/ride-together/store/rideTogetherStore'

export function useActiveRiderSignal(
  signal: RideTogetherPin | null | undefined,
): RideTogetherPin | null {
  return useActivePin(
    signal,
    useRideTogetherStore((s) => s.relayClock),
  )
}

export function useActivePin(
  signal: RideTogetherPin | null | undefined,
  relayClock: RelayClock | null,
): RideTogetherPin | null {
  const [expired, setExpired] = useState<RideTogetherPin | null>(null)

  useEffect(() => {
    if (!signal || !relayClock) return
    const leftMs = signalTimeLeftMs(signal, relayClock)
    if (leftMs <= 0) return
    const id = setTimeout(() => setExpired(signal), leftMs)
    return () => clearTimeout(id)
  }, [signal, relayClock])

  const active =
    signal && relayClock && expired !== signal && signalTimeLeftMs(signal, relayClock) > 0
  return active ? signal : null
}
