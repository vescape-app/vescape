import type { MapOrientationMode } from '@/modules/map/constants/mapStyles'

export function getGpsPuckBearing({
  orientationMode,
  approximateFix,
  stale = false,
  phoneHeadingDeg,
  gpsBearingDeg,
}: {
  orientationMode: MapOrientationMode
  approximateFix: boolean
  stale?: boolean
  phoneHeadingDeg: number | null
  gpsBearingDeg: number | null
}): number | null {
  if (stale) return null
  if (orientationMode === 'phoneHeading') return phoneHeadingDeg
  return approximateFix ? null : gpsBearingDeg
}
