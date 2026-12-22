import { formatLengthMeters, lengthToMeters, type DistanceUnit } from '@/helpers/units'
import { formatTiltDuration } from '@/modules/board/lib/tiltReadout'

export interface TiltReturnScale {
  kind: 'time' | 'distance'
  max: number
  marks: readonly number[]
  distanceUnit: DistanceUnit
}

const TIME_MAX_MS = 10 * 60_000
const TIME_MARKS_MS = [10_000, 30_000, 60_000, 120_000, 300_000]
const DISTANCE_MAX = { km: 1_000, mi: 3_000 }
const DISTANCE_MARKS = { km: [20, 50, 100, 250, 500], mi: [50, 150, 300, 750, 1_500] }

export function tiltReturnScale(
  kind: TiltReturnScale['kind'],
  distanceUnit: DistanceUnit,
): TiltReturnScale {
  if (kind === 'time') return { kind, max: TIME_MAX_MS, marks: TIME_MARKS_MS, distanceUnit }
  return {
    kind,
    max: lengthToMeters(DISTANCE_MAX[distanceUnit], distanceUnit),
    marks: DISTANCE_MARKS[distanceUnit].map((mark) => lengthToMeters(mark, distanceUnit)),
    distanceUnit,
  }
}

export function formatTiltReturn(
  amount: number,
  { kind, distanceUnit }: Pick<TiltReturnScale, 'kind' | 'distanceUnit'>,
): string {
  'worklet'
  return kind === 'time' ? formatTiltDuration(amount) : formatLengthMeters(amount, distanceUnit)
}
