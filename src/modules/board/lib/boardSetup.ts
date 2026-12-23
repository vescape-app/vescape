import type { BatteryConfig } from 'vescape-core'

import { deriveBatteryConfig } from '@/modules/battery/lib'
import { fmtVoltageRange } from '@/helpers/format'

export type BatterySummary = ReturnType<typeof getBatterySummary>

export function parseVoltage(raw: string): number | null {
  const parsed = Number(raw.trim().replace(',', '.') || Number.NaN)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

export function manualBatteryConfig(minVoltage: string, maxVoltage: string): BatteryConfig | null {
  const min = parseVoltage(minVoltage)
  const max = parseVoltage(maxVoltage)
  if (min == null || max == null || max <= min) return null
  return { mode: 'manual', minVoltage: min, maxVoltage: max }
}

export function sameBatteryConfig(a: BatteryConfig | null, b: BatteryConfig | null): boolean {
  if (a?.mode === 'preset' && b?.mode === 'preset') {
    return (
      a.cellPresetId === b.cellPresetId &&
      a.seriesCount === b.seriesCount &&
      a.parallelCount === b.parallelCount
    )
  }
  if (a?.mode === 'manual' && b?.mode === 'manual') {
    return a.minVoltage === b.minVoltage && a.maxVoltage === b.maxVoltage
  }
  return a === b
}

export function fmtPackSize(seriesCount: number, parallelCount: number): string {
  return `${seriesCount}S${parallelCount}P`
}

export function getBatterySummary(config: BatteryConfig | null) {
  if (!config) {
    return {
      title: 'Not configured',
      value: 'Tap to add battery config',
      hint: 'Used for voltage and SoC display',
    }
  }
  const derived = deriveBatteryConfig(config)
  if (derived.warning) {
    return {
      title: 'Incomplete config',
      value: derived.warning,
      hint: 'Tap to fix battery config',
    }
  }
  const voltage = fmtVoltageRange(derived.minVoltage, derived.maxVoltage)
  if (config.mode === 'manual') {
    return { title: 'Manual voltage range', value: voltage, hint: 'Manual pack voltage' }
  }
  return {
    title: derived.preset ? `${derived.preset.brand} ${derived.preset.model}` : 'Cell preset',
    value: `${fmtPackSize(config.seriesCount, config.parallelCount)}, ${voltage}`,
    hint:
      derived.nominalWh != null
        ? `${Math.round(derived.nominalWh)} Wh nominal`
        : 'Preset pack config',
  }
}
