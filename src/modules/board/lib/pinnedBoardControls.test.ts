import { describe, expect, test } from 'bun:test'

import {
  orderPinnedBoardControls,
  togglePinnedBoardControl,
  visiblePinnedBoardControls,
} from '@/modules/board/lib/pinnedBoardControls'

describe('pinnedBoardControls', () => {
  test('orders pinned controls in fixed Board drawer order', () => {
    expect(orderPinnedBoardControls(['legal', 'move', 'tune', 'tilt', 'lights'])).toEqual([
      'tune',
      'lights',
      'tilt',
      'move',
      'legal',
    ])
  })

  test('toggles controls on and off while maintaining fixed order', () => {
    expect(togglePinnedBoardControl([], 'legal')).toEqual(['legal'])
    expect(togglePinnedBoardControl(['legal'], 'lights')).toEqual(['lights', 'legal'])
    expect(togglePinnedBoardControl(['lights', 'legal'], 'lights')).toEqual(['legal'])
  })

  test('filters unavailable controls offline while keeping legal mode visible', () => {
    const all = ['tune', 'lights', 'tilt', 'move', 'legal'] as const
    expect(
      visiblePinnedBoardControls(all, {
        hasCompatibleProfiles: false,
        quickControlsEnabled: false,
      }),
    ).toEqual(['legal'])

    expect(
      visiblePinnedBoardControls(all, {
        hasCompatibleProfiles: true,
        quickControlsEnabled: false,
      }),
    ).toEqual(['tune', 'legal'])

    expect(
      visiblePinnedBoardControls(all, {
        hasCompatibleProfiles: false,
        quickControlsEnabled: true,
      }),
    ).toEqual(['lights', 'tilt', 'move', 'legal'])

    expect(
      visiblePinnedBoardControls(all, {
        hasCompatibleProfiles: true,
        quickControlsEnabled: true,
      }),
    ).toEqual(['tune', 'lights', 'tilt', 'move', 'legal'])
  })
})
