/**
 * @parity /watch/wearos/src/main/java/app/vescape/wear/TiltStick.kt
 * @parity /modules/vescape-core/ios/watch/WatchTiltStick.swift
 */

import { TILT_CENTER } from '@/modules/board/lib/remoteTiltPresentation'

const TILT_HALF_RANGE = 255 - TILT_CENTER
const MAX_STEP_MS = 50
export const TILT_STICK_HAPTIC_NOTCH_PERCENT = 5

export function tiltPercent(value: number): number {
  return ((value - TILT_CENTER) * 100) / TILT_HALF_RANGE
}

export function tiltValue(percent: number): number {
  const clamped = Math.max(-100, Math.min(100, percent))
  const raw = Math.round(TILT_CENTER + (clamped / 100) * TILT_HALF_RANGE)
  return Math.max(0, Math.min(255, raw))
}

export function stickRatePercentPerSecond(
  deflectionPx: number,
  deadzonePx: number,
  fullPx: number,
  ratePercent: number,
): number {
  const magnitude = Math.abs(deflectionPx)
  if (magnitude <= deadzonePx || fullPx <= deadzonePx) return 0
  const fraction = Math.max(0, Math.min(1, (magnitude - deadzonePx) / (fullPx - deadzonePx)))
  return Math.sign(deflectionPx) * ratePercent * fraction * fraction
}

export function integrateTilt(
  percent: number,
  ratePercentPerSecond: number,
  elapsedMs: number,
): number {
  const stepMs = Math.max(0, Math.min(MAX_STEP_MS, elapsedMs))
  const next = percent + (ratePercentPerSecond * stepMs) / 1000
  return Math.max(-100, Math.min(100, next))
}

export function formatTilt(percent: number): string {
  const rounded = Math.round(percent)
  if (rounded === 0) return '0%'
  return rounded > 0 ? `+${rounded}%` : `${rounded}%`
}

export function tiltNotch(percent: number): number {
  return Math.floor(percent / TILT_STICK_HAPTIC_NOTCH_PERCENT)
}
