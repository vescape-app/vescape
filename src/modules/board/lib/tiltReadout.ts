import type { RemoteTiltState } from 'vescape-core'

import type { ReadoutValue } from '@/components/base/Readout'
import { TILT_CENTER } from '@/modules/board/lib/remoteTiltPresentation'
import { formatTilt, tiltPercent } from '@/modules/board/lib/tiltStick'

function formatTiltAngle(percent: number, angleLimitDeg: number, deadband: number): string {
  const input = Math.abs(percent) / 100
  const scaled = input <= deadband ? 0 : (input - deadband) / (1 - deadband)
  const angleDeg = Math.sign(percent) * scaled * angleLimitDeg
  const text = Math.abs(angleDeg).toFixed(1)
  if (Number(text) === 0) return '0.0°'
  return `${angleDeg > 0 ? '+' : '-'}${text}°`
}

export function tiltReadout(
  state: RemoteTiltState | null,
  angleLimitDeg: number | null,
  deadband: number,
): ReadoutValue | null {
  if (!state || state.value === TILT_CENTER) return null
  const percent = tiltPercent(state.value)
  return {
    value:
      angleLimitDeg == null
        ? formatTilt(percent)
        : formatTiltAngle(percent, angleLimitDeg, deadband),
    caption: state.decay
      ? `${Math.ceil(Math.max(0, state.decay.totalMs - state.decay.elapsedMs) / 1000)}s`
      : undefined,
  }
}
