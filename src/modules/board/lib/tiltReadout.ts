import type { RemoteTiltState } from 'vescape-core'

import type { ReadoutValue } from '@/components/base/Readout'
import { formatLengthMeters, type DistanceUnit } from '@/helpers/units'
import { TILT_CENTER } from '@/modules/board/lib/remoteTiltPresentation'
import { formatTilt, tiltPercent, tiltValue } from '@/modules/board/lib/tiltStick'

export interface TiltAngleScale {
  limitDeg: number | null
  deadband: number
}

export function isNeutralTilt(percent: number, deadband: number): boolean {
  'worklet'
  return Math.abs(percent) / 100 <= deadband
}

export function settledTiltValue(percent: number, deadband: number): number {
  return isNeutralTilt(percent, deadband) ? TILT_CENTER : tiltValue(percent)
}

export function reachesNeutralTilt(previous: number, next: number, deadband: number): boolean {
  if (isNeutralTilt(previous, deadband)) return false
  return isNeutralTilt(next, deadband) || Math.sign(previous) !== Math.sign(next)
}

export function formatTiltAngle(percent: number, { limitDeg, deadband }: TiltAngleScale): string {
  'worklet'
  if (limitDeg == null) return formatTilt(percent)
  const input = Math.abs(percent) / 100
  const scaled = isNeutralTilt(percent, deadband) ? 0 : (input - deadband) / (1 - deadband)
  const text = (scaled * limitDeg).toFixed(1)
  if (Number(text) === 0) return '0.0°'
  return `${percent > 0 ? '+' : '-'}${text}°`
}

export function formatTiltDuration(ms: number): string {
  'worklet'
  const totalSeconds = Math.ceil(Math.max(0, ms) / 1000)
  if (totalSeconds < 60) return `${totalSeconds}s`
  const seconds = totalSeconds % 60
  return `${Math.floor(totalSeconds / 60)}:${seconds < 10 ? '0' : ''}${seconds}`
}

export function tiltReadout(
  state: RemoteTiltState | null,
  scale: TiltAngleScale,
  distanceUnit: DistanceUnit,
): ReadoutValue | null {
  if (!state || state.value === TILT_CENTER) return null
  return {
    value: formatTiltAngle(tiltPercent(state.value), scale),
    caption: state.decay
      ? formatTiltDuration(state.decay.totalMs - state.decay.elapsedMs)
      : state.distanceDecay
        ? formatLengthMeters(
            Math.max(0, state.distanceDecay.totalM - state.distanceDecay.travelledM),
            distanceUnit,
          )
        : undefined,
  }
}
