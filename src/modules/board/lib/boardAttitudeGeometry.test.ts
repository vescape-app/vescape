import { describe, expect, test } from 'bun:test'

import {
  boardAttitudePose,
  curvedDeckMatrix,
  endOnTirePose,
  type AttitudeMatrix,
} from './boardAttitudeGeometry'

function project(matrix: AttitudeMatrix, x: number, y: number) {
  return [matrix[0] * x + matrix[1] * y + matrix[2], matrix[3] * x + matrix[4] * y + matrix[5]]
}

function samePoint(a: number[], b: number[]) {
  expect(a[0]).toBeCloseTo(b[0], 8)
  expect(a[1]).toBeCloseTo(b[1], 8)
}

describe('orthographic board outline', () => {
  test('yaw shows nose and tail while keeping deck, rail and bevel endpoints joined', () => {
    for (const yaw of [-90, -45, 0, 45, 90]) {
      for (const roll of [0, 25, 90]) {
        const pose = boardAttitudePose(roll, 24, 24, 24, yaw)
        const top = curvedDeckMatrix(roll, 89, 218, 0, 0, -12, yaw)
        const nearY = -64
        samePoint(project(top, 218, nearY), project(pose.nearRail, 218, 12))
        samePoint(project(top, 218, nearY), project(pose.rightCap, 21, nearY))
        samePoint(project(pose.bottom, 197, nearY), project(pose.rightCap, 0, nearY))
      }
    }
    const nose = boardAttitudePose(25, 24, 24, 24, 90)
    const tail = boardAttitudePose(25, 24, 24, 24, -90)
    expect(nose.rightCap[1]).toBe(1)
    expect(tail.leftCap[1]).toBe(-1)
    expect(nose.nearRail[0]).toBe(0)
    expect(endOnTirePose(0, 90).opacity).toBe(1)
    expect(endOnTirePose(0, -90).opacity).toBe(1)
    expect(endOnTirePose(0, 0).opacity).toBe(0)
    const endWheel = endOnTirePose(0, 90).matrix
    samePoint(project(endWheel, -43, -78), [-43, -78])
    samePoint(project(endWheel, 43, 78), [43, 78])
  })
  test('deck/cap/rail corners stay joined through a full roll, including vertical faces', () => {
    for (let roll = -180; roll <= 180; roll++) {
      const pose = boardAttitudePose(roll)
      for (const y of [-64, 64]) {
        samePoint(project(pose.top, 218, y), project(pose.rightCap, 21, y))
        samePoint(project(pose.bottom, 197, y), project(pose.rightCap, 0, y))
        samePoint(project(pose.top, -218, y), project(pose.leftCap, 21, y))
        samePoint(project(pose.bottom, -197, y), project(pose.leftCap, 0, y))
      }
      const nearY = Math.cos((roll * Math.PI) / 180) < -1e-8 ? 64 : -64
      samePoint(project(pose.nearRail, 218, 12), project(pose.top, 218, nearY))
      samePoint(project(pose.nearRail, 197, -12), project(pose.bottom, 197, nearY))
    }
  })

  test('swaps visible side after rolling past edge-on and closes the tread at both rings', () => {
    for (const roll of [-180, -135, -90, -25, 0, 25, 90, 135, 180]) {
      const pose = boardAttitudePose(roll)
      for (const x of [-78, 78]) {
        const ends = [project(pose.tread, x, -43)[1], project(pose.tread, x, 43)[1]].sort(
          (a, b) => a - b,
        )
        const rings = [project(pose.nearTire, x, 0)[1], project(pose.farTire, x, 0)[1]].sort(
          (a, b) => a - b,
        )
        expect(ends[0]).toBeCloseTo(rings[0], 8)
        expect(ends[1]).toBeCloseTo(rings[1], 8)
      }
      expect(pose.topVisible + pose.bottomVisible).toBe(1)
    }
    expect(boardAttitudePose(25).nearTire[5]).toBeGreaterThan(0)
    expect(boardAttitudePose(155).nearTire[5]).toBeLessThan(0)
  })

  test('edge-on fallback covers singular ellipses and rails without affecting ordinary riding', () => {
    for (const roll of [-90, 90, 270]) expect(boardAttitudePose(roll).edgeOnOpacity).toBe(1)
    for (const roll of [-28, 0, 25, 180]) expect(boardAttitudePose(roll).edgeOnOpacity).toBe(0)
    expect(boardAttitudePose(89.5).edgeOnOpacity).toBeGreaterThan(0)
    expect(boardAttitudePose(89.5).edgeOnOpacity).toBeLessThan(1)
  })

  test('neutral and inverted poses are centered and missing telemetry returns neutral', () => {
    const neutral = boardAttitudePose(0)
    expect(project(neutral.nearRail, 0, 12)[1]).toBe(-12)
    expect(project(neutral.nearRail, 0, -12)[1]).toBe(12)
    for (let i = 0; i < 9; i++) {
      expect(neutral.nearTire[i]).toBeCloseTo(neutral.farTire[i], 8)
      expect(boardAttitudePose(180).nearTire[i]).toBeCloseTo(neutral.nearTire[i], 8)
    }
    for (const value of [null, NaN, Infinity, -Infinity, 360]) {
      expect(boardAttitudePose(value)).toEqual(neutral)
    }
  })
})

test('tread generators touch both ellipses and bound the outward far arc', () => {
  for (const yaw of [-89.99, -63, -10, 0, 10, 63, 89.99]) {
    for (const roll of [-87, -30, 0, 30, 87]) {
      const pose = boardAttitudePose(roll, 24, 24, 24, yaw)
      const dx = pose.farTire[2] - pose.nearTire[2]
      const dy = pose.farTire[5] - pose.nearTire[5]
      for (const x of [-78, 78]) {
        samePoint(project(pose.farTireArc, x, 0), project(pose.tread, x, 43))
        for (const [matrix, width] of [
          [pose.nearTire, -43],
          [pose.farTire, 43],
        ] as const) {
          const [px, py] = project(pose.tread, x, width)
          const u = (px - matrix[2]) / matrix[0]
          const v = (py - matrix[5]) / matrix[4]
          expect(Math.hypot(u, v)).toBeCloseTo(78, 8)
          expect(u * dx * matrix[4] + v * dy * matrix[0]).toBeCloseTo(0, 7)
        }
      }
      expect(-pose.farTireArc[1] * dx - pose.farTireArc[4] * dy).toBeGreaterThanOrEqual(0)
    }
  }
})

test('end-on tread converges to the rolled tire corners for either yaw sign', () => {
  for (const sign of [-1, 1]) {
    for (const roll of [-90, -40, 0, 40, 90]) {
      const end = endOnTirePose(roll, sign * 90).matrix
      for (const yaw of [sign * 89.9999999, sign * 90]) {
        const pose = boardAttitudePose(roll, 24, 24, 24, yaw)
        for (const x of [-78, 78]) {
          for (const w of [-43, 43]) {
            samePoint(project(pose.tread, x, w), project(end, w, sign * x))
          }
        }
      }
    }
  }
})

test('reversing yaw or roll mirrors the same tread silhouette', () => {
  const tread = (roll: number, yaw: number) => boardAttitudePose(roll, 24, 24, 24, yaw).tread
  for (const yaw of [1, 45, 89.999, 90]) {
    for (const roll of [1, 45, 89.999]) {
      for (const x of [-78, 78]) {
        for (const width of [-43, 43]) {
          const [px, py] = project(tread(roll, yaw), x, width)
          samePoint(project(tread(roll, -yaw), -x, width), [-px, py])
          samePoint(project(tread(-roll, yaw), -x, width), [px, -py])
        }
      }
    }
  }
})
