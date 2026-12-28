import {
  decimalStep,
  formatQuantity,
  presentQuantity,
  quantityFromBase,
  quantityToBase,
  type DistanceUnit,
  type TemperatureUnit,
} from '@/helpers/units'
import {
  ALERT_BEEP_COUNT_DEFAULT,
  getAlertSounds,
  type AlertSound,
  type AlertSoundCategory,
  type AlertSpec,
} from 'vescape-core'

import type { DerivedBatteryConfig } from '@/modules/battery/lib/types'
import { telemetryByControlId } from '@/modules/board/constants/telemetry'
import {
  DEFAULT_ALERT_SEEDS,
  type TelemetryAlertTab as AlertTab,
} from '@/modules/board/constants/telemetryThresholds'
import type { DraftAlertRule } from '@/modules/alerts/lib/customAlertRules'
import {
  ALERT_SEVERITY_DEFAULT,
  formatGeigerAlertSound,
  parseAlertSoundString,
  parseGeigerAlertSound,
  parseSlotAlertSound,
  parseTtsAlertSound,
  parseVoiceAlertSound,
  slotSoundPart,
} from '@/modules/alerts/lib/alertSoundString'

export function getPresetsForCategory(category: AlertSoundCategory): AlertSound[] {
  return getAlertSounds().filter((p) => p.category === category)
}

export function mySoundOptions(
  category: AlertSoundCategory,
  mySounds: { id: string; name: string }[],
): AlertSound[] {
  const kind = category === 'single' ? 'alert' : 'geiger'
  return mySounds.map((sound) => ({ name: sound.name, uri: `${kind}:my:${sound.id}`, category }))
}

export function getDefaultMessageTemplate(
  controlId: string,
  batteryConfig: DerivedBatteryConfig | null,
): string {
  if (controlId === 'battery') {
    return batteryConfig ? 'Battery {percent}%' : 'Battery {voltage}V'
  }
  const metric = telemetryByControlId[controlId]
  if (metric) return `${metric.label.replace(/ temp$/, '')} {value} {unit}`
  return '{value} {unit}'
}

export function getMessagePlaceholders(
  controlId: string,
  batteryConfig: DerivedBatteryConfig | null,
): string[] {
  const base = ['{value}', '{threshold}', '{unit}']
  if (controlId === 'battery') {
    return [...base, batteryConfig ? '{percent}' : '{voltage}']
  }
  return base
}

export function renderPreviewTemplate(
  template: string,
  threshold: number,
  unit: string,
  dialConfig: ReturnType<typeof getAlertDialConfig>,
  controlId: string,
  batteryConfig: DerivedBatteryConfig | null,
  distanceUnit: DistanceUnit = 'km',
  temperatureUnit: TemperatureUnit = 'celsius',
): string {
  const metric = telemetryByControlId[controlId]
  const preferences = { distanceUnit, temperatureUnit }
  const formatted = metric?.quantity
    ? formatQuantity(threshold, metric.quantity, preferences)
    : dialConfig.format(threshold)
  const displayUnit = metric?.quantity ? presentQuantity(metric, preferences).unit : unit
  let result = template
    .replace(/\{value\}/g, formatted)
    .replace(/\{threshold\}/g, formatted)
    .replace(/\{unit\}/g, displayUnit)
  if (controlId === 'battery') {
    if (batteryConfig) {
      result = result.replace(/\{percent\}/g, formatted)
    } else {
      result = result.replace(/\{voltage\}/g, formatted)
    }
  }
  return result
}

export function getAlertDialConfig(controlId: string, batteryConfig: DerivedBatteryConfig | null) {
  if (controlId === 'battery' && batteryConfig) {
    return {
      min: 0,
      max: 100,
      step: 1,
      format: (v: number) => `${Math.round(v)}`,
      unit: '%',
    }
  }
  const metric = telemetryByControlId[controlId]
  if (!metric) return { min: 0, max: 100, step: 1, format: (v: number) => String(v), unit: '' }
  return {
    min: metric.chartRange.min,
    max: metric.chartRange.max,
    step: decimalStep(metric.decimals),
    format: metric.format,
    unit: metric.unit,
  }
}

export function geigerPickerSound(spec: string): string {
  if (parseAlertSoundString(spec)?.kind === 'geiger') return spec
  return formatGeigerAlertSound(parseGeigerAlertSound(spec) ?? 'soft')
}

export function getEditFormDefaults(
  editRule: DraftAlertRule,
  dialConfig: ReturnType<typeof getAlertDialConfig>,
  batteryConfig: DerivedBatteryConfig | null,
) {
  const tts = parseTtsAlertSound(editRule.spec)
  const voice = parseVoiceAlertSound(editRule.spec)
  const tab = (
    tts || voice ? 'message' : editRule.thresholdMax != null ? 'geiger' : 'single'
  ) as AlertTab
  const slot = tab === 'single' ? parseSlotAlertSound(editRule.spec) : null
  return {
    tab,
    threshold: editRule.threshold,
    thresholdMax: editRule.thresholdMax ?? dialConfig.max,
    spec: slot
      ? `alert:${slotSoundPart(editRule.spec)}`
      : tab === 'geiger'
        ? geigerPickerSound(editRule.spec)
        : editRule.spec,
    messageTemplate: tts?.text ?? getDefaultMessageTemplate(editRule.controlId, batteryConfig),
    severity: tts?.severity ?? voice?.severity ?? ALERT_SEVERITY_DEFAULT,
    messageTts: tts != null,
    repeatEverySeconds: editRule.repeatEverySeconds,
    beepCount: slot?.count ?? ALERT_BEEP_COUNT_DEFAULT,
  }
}

export function getNewFormDefaults(
  dialConfig: ReturnType<typeof getAlertDialConfig>,
  defaultSpec: AlertSpec,
  geigerSpec: AlertSpec,
  controlId: string,
  batteryConfig: DerivedBatteryConfig | null,
  distanceUnit: DistanceUnit = 'km',
  temperatureUnit: TemperatureUnit = 'celsius',
) {
  const quantity = telemetryByControlId[controlId]?.quantity
  const preferences = { distanceUnit, temperatureUnit }
  const snap = (v: number) => {
    if (quantity) {
      const display = Math.min(
        Math.floor(quantityFromBase(dialConfig.max, quantity, preferences)),
        Math.max(
          Math.ceil(quantityFromBase(dialConfig.min, quantity, preferences)),
          Math.round(quantityFromBase(v, quantity, preferences)),
        ),
      )
      return quantityToBase(display, quantity, preferences)
    }
    return Math.min(
      dialConfig.max,
      Math.max(dialConfig.min, Math.round(v / dialConfig.step) * dialConfig.step),
    )
  }
  const high = snap(dialConfig.min + (dialConfig.max - dialConfig.min) * 0.75)

  const preset = DEFAULT_ALERT_SEEDS[controlId]
  if (preset) {
    return {
      tab: preset.tab,
      threshold: snap(preset.threshold),
      thresholdMax: preset.thresholdMax != null ? snap(preset.thresholdMax) : high,
      spec: preset.tab === 'geiger' ? geigerSpec : defaultSpec,
      messageTemplate: getDefaultMessageTemplate(controlId, batteryConfig),
      repeatEverySeconds: null,
      beepCount: ALERT_BEEP_COUNT_DEFAULT,
      severity: ALERT_SEVERITY_DEFAULT,
      messageTts: false,
    }
  }

  return {
    tab: 'single' as AlertTab,
    threshold: snap((dialConfig.min + dialConfig.max) / 2),
    thresholdMax: high,
    spec: defaultSpec,
    messageTemplate: getDefaultMessageTemplate(controlId, batteryConfig),
    repeatEverySeconds: null,
    beepCount: ALERT_BEEP_COUNT_DEFAULT,
    severity: ALERT_SEVERITY_DEFAULT,
    messageTts: false,
  }
}
