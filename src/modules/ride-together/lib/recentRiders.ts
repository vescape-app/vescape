import type { RecentRider } from 'vescape-core'

import { rideDistanceFromMeters, rideDistanceUnit, type DistanceUnit } from '@/helpers/units'

const DAY_MS = 24 * 60 * 60_000

export function recentRidersNotLive(
  recent: RecentRider[],
  live: readonly { id: string }[],
): RecentRider[] {
  const liveIds = new Set(live.map((rider) => rider.id))
  return recent.filter((rider) => !liveIds.has(rider.accountId))
}

export function recentRiderStatus(
  rider: RecentRider,
  nowMs: number,
  distanceUnit: DistanceUnit,
): string {
  return `${coarseDistance(rider.distanceKm, distanceUnit)} · ${lastSeenLabel(rider.lastSeenDay, nowMs)}`
}

function coarseDistance(distanceKm: number, distanceUnit: DistanceUnit): string {
  const rounded = Math.round(rideDistanceFromMeters(distanceKm * 1_000, distanceUnit))
  return `${rounded < 1 ? '< 1' : rounded} ${rideDistanceUnit(distanceUnit)}`
}

function lastSeenLabel(utcDay: string, nowMs: number): string {
  const days = Math.floor((nowMs - Date.parse(utcDay)) / DAY_MS)
  if (days < 1) return 'today'
  return days === 1 ? 'yesterday' : `${days} days ago`
}
