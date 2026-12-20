import type { RideTogetherPin } from 'vescape-core'

export interface RelayClock {
  relayNow: number
  receivedAt: number
}

export const monotonicNowMs = (): number => performance.now()

export function relayNow(clock: RelayClock, localNow = monotonicNowMs()): number {
  return clock.relayNow + (localNow - clock.receivedAt)
}

export function signalTimeLeftMs(
  signal: RideTogetherPin,
  clock: RelayClock,
  localNow = monotonicNowMs(),
): number {
  return Math.max(0, signal.expiresAt - relayNow(clock, localNow))
}

export function topRiderSignal(
  signals: readonly RideTogetherPin[],
  clock: RelayClock,
  rankOf: (kind: string) => number | null,
  localNow = monotonicNowMs(),
): RideTogetherPin | null {
  let top: RideTogetherPin | null = null
  let topRank = -Infinity
  for (const signal of signals) {
    const rank = rankOf(signal.kind)
    if (rank === null || signalTimeLeftMs(signal, clock, localNow) <= 0) continue
    if (top === null || rank > topRank || (rank === topRank && signal.startedAt > top.startedAt)) {
      top = signal
      topRank = rank
    }
  }
  return top
}
