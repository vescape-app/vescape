import { describe, expect, it } from 'bun:test'

import {
  boardNamesLinkedTo,
  RADAR_BANDS,
  radarOffset,
  sharedDeviceNames,
  trackRadarBlips,
} from '@/modules/board/lib/pairRadar'

const device = (id: string, rssi = -50, name = id) => ({ id, name, rssi })

describe('trackRadarBlips', () => {
  it('returns the same list while nothing visible changes', () => {
    const first = trackRadarBlips([], [device('a', -50), device('b', -70)])
    expect(trackRadarBlips(first, [device('a', -52), device('b', -68)])).toBe(first)
  })

  it('keeps every board in its slot when another one disappears', () => {
    const first = trackRadarBlips([], [device('a'), device('b'), device('c')])
    const without = trackRadarBlips(first, [device('b'), device('c')])
    expect(without.map(({ id, slot }) => [id, slot])).toEqual([
      ['b', 1],
      ['c', 2],
    ])
    expect(trackRadarBlips(without, [device('b'), device('c'), device('d')]).at(-1)).toEqual({
      id: 'd',
      slot: 0,
      band: 'strong',
    })
  })

  it('leaves boards that do not fit off the radar', () => {
    const devices = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => device(id))
    expect(trackRadarBlips([], devices).map(({ id }) => id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
  })
})

describe('radarOffset', () => {
  it('keeps boards apart for every mix of signals on a narrow phone', () => {
    const bands = ['strong', 'good', 'weak'] as const
    for (let a = 0; a < 6; a++) {
      for (let b = a + 1; b < 6; b++) {
        for (const bandA of bands) {
          for (const bandB of bands) {
            const p = radarOffset({ id: 'a', slot: a, band: bandA }, 360)
            const q = radarOffset({ id: 'b', slot: b, band: bandB }, 360)
            const touching = (RADAR_BANDS[bandA].size + RADAR_BANDS[bandB].size) / 2
            expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(touching)
          }
        }
      }
    }
  })
})

describe('boardNamesLinkedTo', () => {
  const link = (bleId: string) => ({ bleId }) as never
  const boards = [
    { id: '1', name: 'Thor', link: link('AA') },
    { id: '2', name: 'Trail', link: link('BB') },
    { id: '3', name: 'Draft', link: null },
    { id: '4', name: 'Thor spare', link: link('AA') },
  ]

  it('finds every board that uses the device', () => {
    expect(boardNamesLinkedTo(boards, 'AA')).toEqual(['Thor', 'Thor spare'])
    expect(boardNamesLinkedTo(boards, 'CC')).toEqual([])
  })

  it('ignores the board that is being linked again', () => {
    expect(boardNamesLinkedTo(boards, 'AA', '1')).toEqual(['Thor spare'])
  })
})

describe('sharedDeviceNames', () => {
  it('lists only names used by more than one device', () => {
    const devices = [device('1', -50, 'Thor301'), device('2', -50, 'Thor301'), device('3')]
    expect([...sharedDeviceNames(devices)]).toEqual(['Thor301'])
  })
})
