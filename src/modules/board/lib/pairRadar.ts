import type { Board } from 'vescape-core'

import { signalBand, type SignalBand } from '@/helpers/signal'

export const RADAR_RING_RADII = [65, 125, 185] as const

const SLOTS_DEG = [-50, 170, 50, -130, 110, -10] as const
const SIDE_MARGIN = 55

export const RADAR_BANDS: Record<SignalBand, { radius: number; size: number }> = {
  strong: { radius: 100, size: 62 },
  good: { radius: 134, size: 50 },
  weak: { radius: 160, size: 38 },
}

export interface RadarBlip {
  id: string
  slot: number
  band: SignalBand
}

interface RadarDevice {
  id: string
  name: string
  rssi: number
}

export function trackRadarBlips(previous: RadarBlip[], devices: RadarDevice[]): RadarBlip[] {
  const present = new Map(devices.map((device) => [device.id, device]))
  const kept = previous.filter((blip) => present.has(blip.id))
  const placed = new Set(kept.map((blip) => blip.id))
  const freeSlots = SLOTS_DEG.map((_, slot) => slot).filter(
    (slot) => !kept.some((blip) => blip.slot === slot),
  )
  let changed = kept.length !== previous.length

  const next = kept.map((blip) => {
    const band = signalBand(present.get(blip.id)!.rssi, blip.band)
    if (band === blip.band) return blip
    changed = true
    return { ...blip, band }
  })
  for (const device of devices) {
    if (placed.has(device.id)) continue
    const slot = freeSlots.shift()
    if (slot === undefined) break
    changed = true
    next.push({ id: device.id, slot, band: signalBand(device.rssi) })
  }
  return changed ? next : previous
}

export function radarOffset(blip: RadarBlip, radarWidth: number): { x: number; y: number } {
  const angleRad = (SLOTS_DEG[blip.slot]! * Math.PI) / 180
  const { radius } = RADAR_BANDS[blip.band]
  const reachX = Math.min(radius, radarWidth / 2 - SIDE_MARGIN)
  return { x: Math.cos(angleRad) * reachX, y: Math.sin(angleRad) * radius }
}

export function radarLabelAbove(blip: RadarBlip): boolean {
  return Math.sin((SLOTS_DEG[blip.slot]! * Math.PI) / 180) < -0.5
}

export function boardNamesLinkedTo(
  boards: Pick<Board, 'id' | 'name' | 'link'>[],
  bleId: string,
  exceptBoardId?: string,
): string[] {
  return boards
    .filter((board) => board.link?.bleId === bleId && board.id !== exceptBoardId)
    .map((board) => board.name)
}

export function sharedDeviceNames(devices: RadarDevice[]): Set<string> {
  const seen = new Set<string>()
  const shared = new Set<string>()
  for (const { name } of devices) {
    if (seen.has(name)) shared.add(name)
    seen.add(name)
  }
  return shared
}
