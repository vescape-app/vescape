import { describe, expect, test } from 'bun:test'

import { odometerWheelPosition } from '@/modules/board/lib/odometerWheels'

function wheels(steps: number, count = 6): number[] {
  return Array.from({ length: count }, (_, wheel) => odometerWheelPosition(steps, wheel))
}

describe('odometer wheels', () => {
  test('the lowest wheel turns continuously and parks between digits', () => {
    expect(wheels(12344.5)).toEqual([4.5, 4, 3, 2, 1, 0])
  })

  test('a higher wheel only turns while every lower wheel rolls from 9 to 0', () => {
    expect(wheels(12348.5)).toEqual([8.5, 4, 3, 2, 1, 0])
    expect(wheels(12349.5)).toEqual([9.5, 4.5, 3, 2, 1, 0])
    expect(wheels(12399.5)).toEqual([9.5, 9.5, 3.5, 2, 1, 0])
  })

  test('a full carry rolls every wheel together and wraps past the last one', () => {
    expect(wheels(999999.5)).toEqual([9.5, 9.5, 9.5, 9.5, 9.5, 9.5])
    expect(wheels(1000000)).toEqual([0, 0, 0, 0, 0, 0])
  })
})
