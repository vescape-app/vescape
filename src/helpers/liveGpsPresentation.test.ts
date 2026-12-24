import { describe, expect, test } from 'bun:test'
import type { LastGpsLocation, LocationEvent } from 'vescape-core'

import {
  getGpsPositionFreshness,
  getLiveGpsPresentation,
  STALE_GPS_MS,
  VERY_OLD_GPS_MS,
} from './liveGpsPresentation'

function location(overrides: Partial<LocationEvent> = {}): LocationEvent {
  return {
    latitude: 50,
    longitude: 19,
    speedMps: null,
    bearingDeg: null,
    courseDeg: null,
    courseSourceTimestamp: null,
    accuracyM: 10,
    altitudeM: null,
    timestamp: 10_000,
    precise: true,
    ...overrides,
  }
}

function saved(overrides: Partial<LastGpsLocation> = {}): LastGpsLocation {
  return {
    latitude: 50,
    longitude: 19,
    timestamp: 10_000,
    ...overrides,
  }
}

describe('getLiveGpsPresentation', () => {
  test('uses approximate fix for initial camera and circle before first precise fix', () => {
    const approximate = location({ precise: false, accuracyM: 80 })

    expect(
      getLiveGpsPresentation({
        preciseFix: null,
        latestApproximateFix: approximate,
        initialApproximateFix: null,
      }),
    ).toMatchObject({
      cameraFix: approximate,
      accuracyFix: approximate,
      accuracyRadiusM: 80,
      nextInitialApproximateFix: approximate,
      degraded: false,
    })
  })

  test('keeps first approximate fix stable until precise fix arrives', () => {
    const first = location({ latitude: 50, precise: false, timestamp: 1_000 })
    const later = location({ latitude: 51, precise: false, timestamp: 2_000 })

    expect(
      getLiveGpsPresentation({
        preciseFix: null,
        latestApproximateFix: later,
        initialApproximateFix: first,
      }).cameraFix,
    ).toBe(first)
  })

  test('clears initial approximate fix once precise fix exists', () => {
    const precise = location({ timestamp: 3_000 })
    const approximate = location({ precise: false, timestamp: 1_000 })

    expect(
      getLiveGpsPresentation({
        preciseFix: precise,
        latestApproximateFix: approximate,
        initialApproximateFix: approximate,
      }),
    ).toMatchObject({
      cameraFix: precise,
      accuracyFix: precise,
      accuracyRadiusM: 10,
      nextInitialApproximateFix: null,
      degraded: false,
    })
  })

  test('shows degraded circle around precise fix after grace period', () => {
    const precise = location({ latitude: 50, longitude: 19, timestamp: 10_000, accuracyM: 5 })
    const approximate = location({
      latitude: 50.001,
      longitude: 19,
      timestamp: 13_000,
      precise: false,
      accuracyM: 30,
    })

    const presentation = getLiveGpsPresentation({
      preciseFix: precise,
      latestApproximateFix: approximate,
      initialApproximateFix: null,
    })

    expect(presentation.cameraFix).toBe(precise)
    expect(presentation.accuracyFix).toBe(precise)
    expect(presentation.accuracyRadiusM).toBeCloseTo(141, 0)
    expect(presentation.degraded).toBe(true)
  })

  test('ignores imprecise fixes inside grace period', () => {
    const precise = location({ timestamp: 10_000, accuracyM: 5 })
    const approximate = location({
      timestamp: 11_000,
      precise: false,
      accuracyM: 80,
    })

    expect(
      getLiveGpsPresentation({
        preciseFix: precise,
        latestApproximateFix: approximate,
        initialApproximateFix: null,
      }),
    ).toMatchObject({
      accuracyFix: precise,
      accuracyRadiusM: 5,
      degraded: false,
    })
  })

  test('passes the native course through as the direction bearing', () => {
    const precise = location({ courseDeg: 91, courseSourceTimestamp: 9_000 })

    expect(
      getLiveGpsPresentation({
        preciseFix: precise,
        latestApproximateFix: precise,
        initialApproximateFix: null,
      }),
    ).toMatchObject({
      directionBearingDeg: 91,
      directionBearingSourceTimestamp: 9_000,
    })
  })

  test('has no direction bearing without a precise fix', () => {
    const approximate = location({ precise: false, courseDeg: 91 })

    expect(
      getLiveGpsPresentation({
        preciseFix: null,
        latestApproximateFix: approximate,
        initialApproximateFix: null,
      }),
    ).toMatchObject({
      directionBearingDeg: null,
      directionBearingSourceTimestamp: null,
    })
  })

  test('classifies freshness thresholds at 2 minutes and 12 hours', () => {
    const base = 1_000_000
    expect(getGpsPositionFreshness(base, base + STALE_GPS_MS - 1)).toBe('fresh')
    expect(getGpsPositionFreshness(base, base + STALE_GPS_MS)).toBe('outdated')
    expect(getGpsPositionFreshness(base, base + VERY_OLD_GPS_MS - 1)).toBe('outdated')
    expect(getGpsPositionFreshness(base, base + VERY_OLD_GPS_MS)).toBe('veryOld')
  })

  test('shows normal puck at fresh saved location without moving camera', () => {
    const pos = saved({ timestamp: 100_000 })
    expect(
      getLiveGpsPresentation({
        preciseFix: null,
        latestApproximateFix: null,
        initialApproximateFix: null,
        savedLocation: pos,
        nowMs: 100_000 + 60_000,
      }),
    ).toMatchObject({
      cameraFix: null,
      accuracyFix: pos,
      accuracyRadiusM: null,
      puckStale: false,
      freshness: 'fresh',
    })
  })

  test('shows transparent puck without arrow when saved location is outdated', () => {
    const pos = saved({ timestamp: 100_000 })
    expect(
      getLiveGpsPresentation({
        preciseFix: null,
        latestApproximateFix: null,
        initialApproximateFix: null,
        savedLocation: pos,
        nowMs: 100_000 + STALE_GPS_MS + 1_000,
      }),
    ).toMatchObject({
      cameraFix: null,
      accuracyFix: pos,
      accuracyRadiusM: null,
      directionBearingDeg: null,
      puckStale: true,
      freshness: 'outdated',
    })
  })

  test('hides puck when saved location is very old', () => {
    const pos = saved({ timestamp: 100_000 })
    expect(
      getLiveGpsPresentation({
        preciseFix: null,
        latestApproximateFix: null,
        initialApproximateFix: null,
        savedLocation: pos,
        nowMs: 100_000 + VERY_OLD_GPS_MS,
      }),
    ).toMatchObject({
      cameraFix: null,
      accuracyFix: null,
      accuracyRadiusM: null,
      puckStale: false,
      freshness: 'veryOld',
    })
  })

  test('ages a live precise fix to transparent after 2 min and hidden after 12 h without clearing cameraFix', () => {
    const precise = location({ timestamp: 100_000, courseDeg: 45, courseSourceTimestamp: 100_000 })
    expect(
      getLiveGpsPresentation({
        preciseFix: precise,
        latestApproximateFix: null,
        initialApproximateFix: null,
        nowMs: 100_000 + STALE_GPS_MS,
      }),
    ).toMatchObject({
      cameraFix: precise,
      accuracyFix: precise,
      accuracyRadiusM: null,
      directionBearingDeg: null,
      puckStale: true,
      freshness: 'outdated',
    })

    expect(
      getLiveGpsPresentation({
        preciseFix: precise,
        latestApproximateFix: null,
        initialApproximateFix: null,
        nowMs: 100_000 + VERY_OLD_GPS_MS,
      }),
    ).toMatchObject({
      cameraFix: precise,
      accuracyFix: null,
      accuracyRadiusM: null,
      directionBearingDeg: null,
      puckStale: false,
      freshness: 'veryOld',
    })
  })

  test('keeps puck at saved position with growing ring when rough fix overlaps it', () => {
    const pos = saved({ latitude: 50, longitude: 19, timestamp: 100_000 })
    const rough = location({
      latitude: 50.0002,
      longitude: 19,
      timestamp: 100_000 + STALE_GPS_MS + 5_000,
      precise: false,
      accuracyM: 60,
    })

    const presentation = getLiveGpsPresentation({
      preciseFix: null,
      latestApproximateFix: rough,
      initialApproximateFix: null,
      savedLocation: pos,
      nowMs: rough.timestamp + 1_000,
    })

    expect(presentation.cameraFix).toBeNull()
    expect(presentation.accuracyFix).toBe(pos)
    expect(presentation.degraded).toBe(true)
    expect(presentation.puckStale).toBe(false)
    expect(presentation.accuracyRadiusM).toBeGreaterThan(60)
  })

  test('moves puck to rough fix when rough fix does not overlap saved position', () => {
    const pos = saved({ latitude: 50, longitude: 19, timestamp: 100_000 })
    const farRough = location({
      latitude: 50.01,
      longitude: 19,
      timestamp: 105_000,
      precise: false,
      accuracyM: 50,
    })

    const presentation = getLiveGpsPresentation({
      preciseFix: null,
      latestApproximateFix: farRough,
      initialApproximateFix: null,
      savedLocation: pos,
      nowMs: 106_000,
    })

    expect(presentation.cameraFix).toBe(farRough)
    expect(presentation.accuracyFix).toBe(farRough)
    expect(presentation.degraded).toBe(false)
    expect(presentation.puckStale).toBe(false)
  })

  test('ages a displayed rough fix in place instead of jumping back to savedLocation', () => {
    const pos = saved({ latitude: 50, longitude: 19, timestamp: 100_000 })
    const farRough = location({
      latitude: 50.05,
      longitude: 19,
      timestamp: 105_000,
      precise: false,
      accuracyM: 50,
    })

    const outdated = getLiveGpsPresentation({
      preciseFix: null,
      latestApproximateFix: farRough,
      initialApproximateFix: farRough,
      savedLocation: pos,
      nowMs: farRough.timestamp + STALE_GPS_MS,
    })
    expect(outdated.accuracyFix).toBe(farRough)
    expect(outdated.puckStale).toBe(true)
    expect(outdated.freshness).toBe('outdated')

    const veryOld = getLiveGpsPresentation({
      preciseFix: null,
      latestApproximateFix: farRough,
      initialApproximateFix: farRough,
      savedLocation: pos,
      nowMs: farRough.timestamp + VERY_OLD_GPS_MS,
    })
    expect(veryOld.accuracyFix).toBeNull()
    expect(veryOld.freshness).toBe('veryOld')
  })

  test('does not revive a very old live precise fix when a distant rough fix arrives', () => {
    const yesterday = location({
      latitude: 50,
      longitude: 19,
      timestamp: 100_000,
      accuracyM: 5,
    })
    const farRough = location({
      latitude: 50.05,
      longitude: 19,
      timestamp: 100_000 + VERY_OLD_GPS_MS + 10_000,
      precise: false,
      accuracyM: 80,
    })

    const presentation = getLiveGpsPresentation({
      preciseFix: yesterday,
      latestApproximateFix: farRough,
      initialApproximateFix: null,
      nowMs: farRough.timestamp + 1_000,
    })

    expect(presentation.accuracyFix).toBe(farRough)
    expect(presentation.cameraFix).toBe(farRough)
    expect(presentation.degraded).toBe(false)
    expect(presentation.puckStale).toBe(false)
  })

  test('preserves cameraBearingDeg while hiding directionBearingDeg when a live fix becomes outdated', () => {
    const precise = location({ timestamp: 100_000, courseDeg: 135, courseSourceTimestamp: 100_000 })
    const presentation = getLiveGpsPresentation({
      preciseFix: precise,
      latestApproximateFix: null,
      initialApproximateFix: null,
      nowMs: 100_000 + STALE_GPS_MS,
    })

    expect(presentation.directionBearingDeg).toBeNull()
    expect(presentation.cameraBearingDeg).toBe(135)
    expect(presentation.puckStale).toBe(true)
  })

  test('ages saved position with overlapping rough fix in place without jumping to rough fix', () => {
    const pos = saved({ latitude: 50.0, longitude: 19, timestamp: 100_000 })
    const overlappingRough = location({
      latitude: 50.0004,
      longitude: 19,
      timestamp: 100_000 + 30_000,
      precise: false,
      accuracyM: 80,
    })

    const initial = getLiveGpsPresentation({
      preciseFix: null,
      latestApproximateFix: overlappingRough,
      initialApproximateFix: null,
      savedLocation: pos,
      nowMs: overlappingRough.timestamp + 1_000,
    })
    expect(initial.cameraFix).toBeNull()
    expect(initial.accuracyFix).toBe(pos)
    expect(initial.degraded).toBe(true)

    const aged = getLiveGpsPresentation({
      preciseFix: null,
      latestApproximateFix: overlappingRough,
      initialApproximateFix: initial.nextInitialApproximateFix,
      savedLocation: pos,
      nowMs: overlappingRough.timestamp + STALE_GPS_MS,
    })
    expect(aged.cameraFix).toBeNull()
    expect(aged.accuracyFix).toBe(pos)
    expect(aged.puckStale).toBe(true)
    expect(aged.freshness).toBe('outdated')
  })

  test('ages distant rough fix in place when an outdated live preciseFix exists', () => {
    const oldPrecise = location({ latitude: 50.0, longitude: 19, timestamp: 100_000 })
    const farRough = location({
      latitude: 50.01,
      longitude: 19,
      timestamp: 100_000 + STALE_GPS_MS + 10_000,
      precise: false,
      accuracyM: 50,
    })

    const initial = getLiveGpsPresentation({
      preciseFix: oldPrecise,
      latestApproximateFix: farRough,
      initialApproximateFix: null,
      nowMs: farRough.timestamp + 1_000,
    })
    expect(initial.cameraFix).toBe(farRough)
    expect(initial.accuracyFix).toBe(farRough)
    expect(initial.nextInitialApproximateFix).toBe(farRough)

    const aged = getLiveGpsPresentation({
      preciseFix: oldPrecise,
      latestApproximateFix: farRough,
      initialApproximateFix: initial.nextInitialApproximateFix,
      nowMs: farRough.timestamp + STALE_GPS_MS,
    })
    expect(aged.cameraFix).toBe(farRough)
    expect(aged.accuracyFix).toBe(farRough)
    expect(aged.puckStale).toBe(true)
    expect(aged.freshness).toBe('outdated')
  })

  test('reports freshnessTimestamp from latestApproximateFix when an older initialApproximateFix is pinned', () => {
    const first = location({ latitude: 50, precise: false, timestamp: 100_000, accuracyM: 80 })
    const later = location({
      latitude: 50.001,
      precise: false,
      timestamp: 400_000,
      accuracyM: 80,
    })

    const presentation = getLiveGpsPresentation({
      preciseFix: null,
      latestApproximateFix: later,
      initialApproximateFix: first,
      nowMs: 401_000,
    })

    expect(presentation.accuracyFix).toBe(first)
    expect(presentation.freshness).toBe('fresh')
    expect(presentation.freshnessTimestamp).toBe(400_000)
  })
})
