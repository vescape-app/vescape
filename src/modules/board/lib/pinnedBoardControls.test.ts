import { describe, expect, test } from 'bun:test'

import {
  orderPinnedBoardControls,
  togglePinnedBoardControl,
} from '@/modules/board/lib/pinnedBoardControls'

describe('pinnedBoardControls', () => {
  test('orders pinned controls in fixed Board drawer order', () => {
    expect(
      orderPinnedBoardControls(['legal', 'move', 'headlight', 'tune', 'tilt', 'main-lights']),
    ).toEqual(['tune', 'main-lights', 'headlight', 'tilt', 'move', 'legal'])
  })

  test('toggles controls on and off while maintaining fixed order', () => {
    expect(togglePinnedBoardControl([], 'legal')).toEqual(['legal'])
  })

  test('main lights and headlight can be pinned independently', () => {
    const both = togglePinnedBoardControl(['headlight'], 'main-lights')
    expect(both).toEqual(['main-lights', 'headlight'])
    expect(togglePinnedBoardControl(both, 'main-lights')).toEqual(['headlight'])
    expect(togglePinnedBoardControl(both, 'headlight')).toEqual(['main-lights'])
  })

  test('keeps only explicitly pinned controls and renders each once', () => {
    expect(orderPinnedBoardControls(['move', 'tune', 'move'])).toEqual(['tune', 'move'])
    expect(orderPinnedBoardControls([])).toEqual([])
  })
})
