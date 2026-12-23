import type { LastGpsLocation, LocationEvent } from 'vescape-core'

import { distanceMeters } from './mapGeometry'

const LIVE_GPS_DEGRADED_GRACE_MS = 2_000
export const STALE_GPS_MS = 2 * 60_000
export const VERY_OLD_GPS_MS = 12 * 60 * 60_000

export type GpsPositionFreshness = 'fresh' | 'outdated' | 'veryOld'

export interface PuckPosition {
  latitude: number
  longitude: number
  timestamp: number
}

interface LiveGpsPresentationArgs {
  preciseFix: LocationEvent | null
  latestApproximateFix: LocationEvent | null
  initialApproximateFix: LocationEvent | null
  savedLocation?: LastGpsLocation | null
  nowMs?: number
  degradedGraceMs?: number
  staleMs?: number
  veryOldMs?: number
}

export interface LiveGpsPresentation {
  cameraFix: LocationEvent | null
  accuracyFix: PuckPosition | null
  accuracyRadiusM: number | null
  directionBearingDeg: number | null
  cameraBearingDeg: number | null
  directionBearingSourceTimestamp: number | null
  nextInitialApproximateFix: LocationEvent | null
  degraded: boolean
  puckStale: boolean
  freshness: GpsPositionFreshness | null
  freshnessTimestamp: number | null
}

export function getGpsPositionFreshness(
  timestamp: number,
  nowMs: number,
  staleMs = STALE_GPS_MS,
  veryOldMs = VERY_OLD_GPS_MS,
): GpsPositionFreshness {
  const ageMs = nowMs - timestamp
  if (ageMs >= veryOldMs) return 'veryOld'
  if (ageMs >= staleMs) return 'outdated'
  return 'fresh'
}

export function getLiveGpsPresentation({
  preciseFix,
  latestApproximateFix,
  initialApproximateFix,
  savedLocation = null,
  nowMs,
  degradedGraceMs = LIVE_GPS_DEGRADED_GRACE_MS,
  staleMs = STALE_GPS_MS,
  veryOldMs = VERY_OLD_GPS_MS,
}: LiveGpsPresentationArgs): LiveGpsPresentation {
  const approxFresh =
    latestApproximateFix != null &&
    (nowMs == null ||
      getGpsPositionFreshness(latestApproximateFix.timestamp, nowMs, staleMs, veryOldMs) ===
        'fresh')

  if (preciseFix) {
    return presentPreciseFix({
      preciseFix,
      latestApproximateFix,
      initialApproximateFix,
      approxFresh,
      nowMs,
      degradedGraceMs,
      staleMs,
      veryOldMs,
    })
  }

  const usableSaved =
    savedLocation &&
    Number.isFinite(savedLocation.latitude) &&
    Number.isFinite(savedLocation.longitude) &&
    Number.isFinite(savedLocation.timestamp)
      ? savedLocation
      : null

  if (usableSaved && !initialApproximateFix) {
    const savedPresentation = presentSavedLocation({
      usableSaved,
      latestApproximateFix,
      approxFresh,
      nowMs,
      staleMs,
      veryOldMs,
    })
    if (savedPresentation) return savedPresentation
  }

  const nextInitialApproximateFix = getNextInitialApproximateFix({
    preciseFix: null,
    latestApproximateFix,
    initialApproximateFix,
  })
  if (!nextInitialApproximateFix) {
    return {
      cameraFix: null,
      accuracyFix: null,
      accuracyRadiusM: null,
      directionBearingDeg: null,
      cameraBearingDeg: null,
      directionBearingSourceTimestamp: null,
      nextInitialApproximateFix: null,
      degraded: false,
      puckStale: false,
      freshness: null,
      freshnessTimestamp: null,
    }
  }

  return presentApproximateFix({
    nextInitialApproximateFix,
    latestApproximateFix,
    nowMs,
    staleMs,
    veryOldMs,
  })
}

function presentPreciseFix({
  preciseFix,
  latestApproximateFix,
  initialApproximateFix,
  approxFresh,
  nowMs,
  degradedGraceMs,
  staleMs,
  veryOldMs,
}: {
  preciseFix: LocationEvent
  latestApproximateFix: LocationEvent | null
  initialApproximateFix: LocationEvent | null
  approxFresh: boolean
  nowMs?: number
  degradedGraceMs: number
  staleMs: number
  veryOldMs: number
}): LiveGpsPresentation {
  const cameraBearingDeg = preciseFix.courseDeg ?? null
  const preciseFreshness =
    nowMs == null
      ? 'fresh'
      : getGpsPositionFreshness(preciseFix.timestamp, nowMs, staleMs, veryOldMs)

  if (preciseFreshness === 'fresh') {
    const degradedAccuracyRadiusM = getDegradedAccuracyRadiusM({
      preciseFix,
      latestApproximateFix,
      degradedGraceMs,
    })
    const activeDegradedRadiusM = approxFresh ? degradedAccuracyRadiusM : null
    return {
      cameraFix: preciseFix,
      accuracyFix: preciseFix,
      accuracyRadiusM: activeDegradedRadiusM ?? preciseFix.accuracyM ?? null,
      directionBearingDeg: preciseFix.courseDeg ?? null,
      cameraBearingDeg,
      directionBearingSourceTimestamp: preciseFix.courseSourceTimestamp ?? null,
      nextInitialApproximateFix: null,
      degraded: activeDegradedRadiusM != null,
      puckStale: false,
      freshness: 'fresh',
      freshnessTimestamp:
        activeDegradedRadiusM != null && latestApproximateFix
          ? latestApproximateFix.timestamp
          : preciseFix.timestamp,
    }
  }

  if (initialApproximateFix) {
    return presentApproximateFix({
      nextInitialApproximateFix: initialApproximateFix,
      latestApproximateFix,
      nowMs,
      staleMs,
      veryOldMs,
    })
  }

  if (latestApproximateFix && !latestApproximateFix.precise && approxFresh) {
    if (preciseFreshness === 'outdated' && overlapsPosition(preciseFix, latestApproximateFix)) {
      return {
        cameraFix: preciseFix,
        accuracyFix: preciseFix,
        accuracyRadiusM:
          distanceMeters(preciseFix, latestApproximateFix) + (latestApproximateFix.accuracyM ?? 0),
        directionBearingDeg: null,
        cameraBearingDeg,
        directionBearingSourceTimestamp: null,
        nextInitialApproximateFix: null,
        degraded: true,
        puckStale: false,
        freshness: 'fresh',
        freshnessTimestamp: latestApproximateFix.timestamp,
      }
    }
    return presentApproximateFix({
      nextInitialApproximateFix: latestApproximateFix,
      latestApproximateFix,
      nowMs,
      staleMs,
      veryOldMs,
    })
  }

  if (preciseFreshness === 'veryOld') {
    return {
      cameraFix: preciseFix,
      accuracyFix: null,
      accuracyRadiusM: null,
      directionBearingDeg: null,
      cameraBearingDeg,
      directionBearingSourceTimestamp: null,
      nextInitialApproximateFix: null,
      degraded: false,
      puckStale: false,
      freshness: 'veryOld',
      freshnessTimestamp: null,
    }
  }

  return {
    cameraFix: preciseFix,
    accuracyFix: preciseFix,
    accuracyRadiusM: null,
    directionBearingDeg: null,
    cameraBearingDeg,
    directionBearingSourceTimestamp: null,
    nextInitialApproximateFix: null,
    degraded: false,
    puckStale: true,
    freshness: 'outdated',
    freshnessTimestamp: preciseFix.timestamp,
  }
}

function presentSavedLocation({
  usableSaved,
  latestApproximateFix,
  approxFresh,
  nowMs,
  staleMs,
  veryOldMs,
}: {
  usableSaved: LastGpsLocation
  latestApproximateFix: LocationEvent | null
  approxFresh: boolean
  nowMs?: number
  staleMs: number
  veryOldMs: number
}): LiveGpsPresentation | null {
  const savedFreshness =
    nowMs == null
      ? 'outdated'
      : getGpsPositionFreshness(usableSaved.timestamp, nowMs, staleMs, veryOldMs)

  if (latestApproximateFix && overlapsPosition(usableSaved, latestApproximateFix)) {
    if (savedFreshness !== 'veryOld' && approxFresh) {
      return {
        cameraFix: null,
        accuracyFix: usableSaved,
        accuracyRadiusM:
          distanceMeters(usableSaved, latestApproximateFix) + (latestApproximateFix.accuracyM ?? 0),
        directionBearingDeg: null,
        cameraBearingDeg: null,
        directionBearingSourceTimestamp: null,
        nextInitialApproximateFix: null,
        degraded: true,
        puckStale: false,
        freshness: 'fresh',
        freshnessTimestamp: latestApproximateFix.timestamp,
      }
    }
    if (!approxFresh) {
      const effectiveTimestamp = Math.max(usableSaved.timestamp, latestApproximateFix.timestamp)
      const effectiveFreshness =
        nowMs == null
          ? savedFreshness
          : getGpsPositionFreshness(effectiveTimestamp, nowMs, staleMs, veryOldMs)
      return {
        cameraFix: null,
        accuracyFix: effectiveFreshness === 'veryOld' ? null : usableSaved,
        accuracyRadiusM: null,
        directionBearingDeg: null,
        cameraBearingDeg: null,
        directionBearingSourceTimestamp: null,
        nextInitialApproximateFix: null,
        degraded: false,
        puckStale: effectiveFreshness === 'outdated',
        freshness: effectiveFreshness,
        freshnessTimestamp: effectiveFreshness === 'veryOld' ? null : effectiveTimestamp,
      }
    }
  }

  if (!latestApproximateFix) {
    return {
      cameraFix: null,
      accuracyFix: savedFreshness === 'veryOld' ? null : usableSaved,
      accuracyRadiusM: null,
      directionBearingDeg: null,
      cameraBearingDeg: null,
      directionBearingSourceTimestamp: null,
      nextInitialApproximateFix: null,
      degraded: false,
      puckStale: savedFreshness === 'outdated',
      freshness: savedFreshness,
      freshnessTimestamp: savedFreshness === 'veryOld' ? null : usableSaved.timestamp,
    }
  }

  return null
}

function presentApproximateFix({
  nextInitialApproximateFix,
  latestApproximateFix,
  nowMs,
  staleMs,
  veryOldMs,
}: {
  nextInitialApproximateFix: LocationEvent
  latestApproximateFix: LocationEvent | null
  nowMs?: number
  staleMs: number
  veryOldMs: number
}): LiveGpsPresentation {
  const freshnessTimestamp = latestApproximateFix?.timestamp ?? nextInitialApproximateFix.timestamp
  const approxFreshness =
    nowMs == null ? 'fresh' : getGpsPositionFreshness(freshnessTimestamp, nowMs, staleMs, veryOldMs)

  if (approxFreshness === 'veryOld') {
    return {
      cameraFix: nextInitialApproximateFix,
      accuracyFix: null,
      accuracyRadiusM: null,
      directionBearingDeg: null,
      cameraBearingDeg: null,
      directionBearingSourceTimestamp: null,
      nextInitialApproximateFix,
      degraded: false,
      puckStale: false,
      freshness: approxFreshness,
      freshnessTimestamp: null,
    }
  }
  if (approxFreshness === 'outdated') {
    return {
      cameraFix: nextInitialApproximateFix,
      accuracyFix: nextInitialApproximateFix,
      accuracyRadiusM: null,
      directionBearingDeg: null,
      cameraBearingDeg: null,
      directionBearingSourceTimestamp: null,
      nextInitialApproximateFix,
      degraded: false,
      puckStale: true,
      freshness: approxFreshness,
      freshnessTimestamp,
    }
  }

  return {
    cameraFix: nextInitialApproximateFix,
    accuracyFix: nextInitialApproximateFix,
    accuracyRadiusM: nextInitialApproximateFix.accuracyM ?? null,
    directionBearingDeg: null,
    cameraBearingDeg: null,
    directionBearingSourceTimestamp: null,
    nextInitialApproximateFix,
    degraded: false,
    puckStale: false,
    freshness: approxFreshness,
    freshnessTimestamp,
  }
}

function overlapsPosition(
  anchor: { latitude: number; longitude: number },
  rough: LocationEvent,
): boolean {
  if (rough.accuracyM == null || !Number.isFinite(rough.accuracyM) || rough.accuracyM <= 0) {
    return false
  }
  return distanceMeters(anchor, rough) <= rough.accuracyM
}

function getNextInitialApproximateFix({
  preciseFix,
  latestApproximateFix,
  initialApproximateFix,
}: Pick<
  LiveGpsPresentationArgs,
  'preciseFix' | 'latestApproximateFix' | 'initialApproximateFix'
>): LocationEvent | null {
  if (preciseFix || !latestApproximateFix) return null
  return initialApproximateFix ?? latestApproximateFix
}

function getDegradedAccuracyRadiusM({
  preciseFix,
  latestApproximateFix,
  degradedGraceMs,
}: Pick<LiveGpsPresentationArgs, 'preciseFix' | 'latestApproximateFix'> & {
  degradedGraceMs: number
}): number | null {
  if (!preciseFix || !latestApproximateFix || latestApproximateFix.precise) return null
  if (latestApproximateFix.timestamp - preciseFix.timestamp <= degradedGraceMs) return null

  return distanceMeters(preciseFix, latestApproximateFix) + (latestApproximateFix.accuracyM ?? 0)
}
