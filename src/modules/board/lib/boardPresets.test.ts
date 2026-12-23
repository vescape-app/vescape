import { describe, expect, test } from 'bun:test'

import {
  boardPresetTab,
  listBoardPresets,
  searchBoardPresets,
} from '@/modules/board/lib/boardPresets'

const search = (query: string) => searchBoardPresets(query)?.map((preset) => preset.name)

describe('searchBoardPresets', () => {
  test('waits until the query can narrow the list', () => {
    expect(searchBoardPresets('')).toBeNull()
    expect(searchBoardPresets(' a')).toBeNull()
  })

  test('puts the exact name first', () => {
    expect(search('adv')?.[0]).toBe('ADV')
    expect(search('adv2')?.[0]).toBe('ADV2')
  })

  test('matches cells and pack size together with the brand', () => {
    expect(search('P42A')?.sort()).toEqual(['ADV Pro', 'GTFO (GT)', 'GTV (GT)'])
    expect(search('20s2p float')?.sort()).toEqual(['ADV', 'ADV Pro', 'ADV2'])
  })

  test('finds nothing for an unknown board', () => {
    expect(search('thor')).toEqual([])
  })
})

describe('listBoardPresets', () => {
  test('lists the popular boards in their chosen order without a brand', () => {
    expect(listBoardPresets(null).map((preset) => preset.id)).toEqual([
      'x7-sport',
      'x7-long-range',
      'adv2',
      'atom',
      'xrv',
      'gtv',
    ])
  })
})

describe('boardPresetTab', () => {
  test('opens the brand only for a board that Popular does not show', () => {
    expect(boardPresetTab(null)).toBeNull()
    expect(boardPresetTab('adv2')).toBeNull()
    expect(boardPresetTab('gosmilo-x9')).toBe('GoSmilo')
  })
})
