import { describe, expect, test } from 'bun:test'

import { BOARD_PRESETS, findBoardPresets } from '@/modules/board/lib/boardPresets'

const names = (query: string, brand: Parameters<typeof findBoardPresets>[1] = null) =>
  findBoardPresets(query, brand).map((preset) => preset.name)

describe('findBoardPresets', () => {
  test('keeps the whole list until the query can narrow it', () => {
    expect(names('')).toHaveLength(BOARD_PRESETS.length)
    expect(names(' a')).toHaveLength(BOARD_PRESETS.length)
  })

  test('puts the exact name first', () => {
    expect(names('adv')[0]).toBe('ADV')
    expect(names('adv2')[0]).toBe('ADV2')
  })

  test('matches cells and pack size together with the brand', () => {
    expect(names('P42A').sort()).toEqual(['ADV Pro', 'GTFO (GT)', 'GTV (GT)'])
    expect(names('20s2p float').sort()).toEqual(['ADV', 'ADV Pro', 'ADV2'])
  })

  test('searches inside the chosen brand only', () => {
    expect(names('x7', 'GoSmilo')).toEqual(['GoSmilo X7'])
    expect(names('thor')).toEqual([])
  })
})
