import { expect, test } from 'bun:test'
import {
  speedFromKmh,
  speedInputToKmh,
  type DistanceUnit,
  type TemperatureUnit,
} from '@/helpers/units'
import { stepDelta } from '@/helpers/numberStep'
import {
  getAlertDialConfig,
  getEditFormDefaults,
  getNewFormDefaults,
  renderPreviewTemplate,
} from './alertFormDefaults'
import { describeAlertRules, formatAlertPresetSummary } from './alertPresets'

const config = getAlertDialConfig('speed', null)

test('new mi speed alerts initialize whole-mph thresholds in canonical km/h', () => {
  const defaults = getNewFormDefaults(config, 'preset:beep', 'preset:beep', 'speed', null, 'mi')
  expect(speedFromKmh(defaults.threshold, 'mi')).toBeCloseTo(22)
  expect(speedFromKmh(defaults.thresholdMax, 'mi')).toBeCloseTo(28)
  const metric = getNewFormDefaults(config, 'preset:beep', 'preset:beep', 'speed', null, 'km')
  expect(metric.threshold).toBe(35)
  expect(metric.thresholdMax).toBe(45)
  const batteryConfig = getAlertDialConfig('battery', null)
  expect(
    getNewFormDefaults(batteryConfig, 'preset:beep', 'preset:beep', 'battery', null, 'mi'),
  ).toEqual(getNewFormDefaults(batteryConfig, 'preset:beep', 'preset:beep', 'battery', null, 'km'))
})

test('Board Top Speed snaps in either direction and clamps canonical physical bounds', () => {
  const edit = (kmh: number, direction: 1 | -1) => {
    const display = speedFromKmh(kmh, 'mi')
    return speedInputToKmh(
      display + direction * stepDelta(display, direction, 5),
      kmh,
      'mi',
      5,
      150,
    )
  }
  expect(edit(40, 1)).toBeCloseTo(40.2336, 10)
  expect(edit(40, -1)).toBeCloseTo(32.18688, 10)
  expect(edit(40.2336, 1)).toBeCloseTo(48.28032, 10)
  expect(edit(40.2336, -1)).toBeCloseTo(32.18688, 10)
  expect(edit(5, -1)).toBe(5)
  expect(edit(150, 1)).toBe(150)
})

test('open form retains exact range endpoints through live unit switches and unrelated edits', () => {
  const rule = {
    id: 'manual-speed',
    controlId: 'speed',
    enabled: true,
    createdAt: 0,
    spec: 'preset:tick',
    repeatEverySeconds: null,
    threshold: 40.2336,
    thresholdMax: 50.123456789,
  }
  let draft = getEditFormDefaults(rule, config, null)
  for (const distanceUnit of ['mi', 'km', 'mi', 'km'] as DistanceUnit[]) {
    const displayed = speedFromKmh(draft.threshold, distanceUnit)
    const displayedMax = speedFromKmh(draft.thresholdMax, distanceUnit)
    expect(speedInputToKmh(displayed, draft.threshold, distanceUnit)).toBe(rule.threshold)
    expect(speedInputToKmh(displayedMax, draft.thresholdMax, distanceUnit)).toBe(rule.thresholdMax)
    draft = {
      ...draft,
      spec: 'preset:tick',
      repeatEverySeconds: 12,
      messageTemplate: 'literal mph',
    }
  }
  expect(draft.threshold).toBe(rule.threshold)
  expect(draft.thresholdMax).toBe(rule.thresholdMax)
  expect(getEditFormDefaults(rule, config, null).threshold).toBe(rule.threshold)
})

test('speed speech previews convert all placeholders, leave literal unit names alone', () => {
  expect(renderPreviewTemplate('{value}', 18.5, 'km/h', config, 'speed', null, 'km')).toBe('19')
  expect(renderPreviewTemplate('{value}', 36, 'km/h', config, 'speed', null, 'mi')).toBe('22')
  const template = '{value} {unit} over {threshold} {unit}; literal km/h'
  expect(renderPreviewTemplate(template, 40, 'km/h', config, 'speed', null, 'mi')).toBe(
    '25 mph over 25 mph; literal km/h',
  )
  expect(renderPreviewTemplate(template, 40.2336, 'km/h', config, 'speed', null, 'km')).toBe(
    '40 km/h over 40 km/h; literal km/h',
  )
})

test('native snapshot descriptions and wizard summaries follow display units', () => {
  const rules = [{ threshold: 35.405568, thresholdMax: 45.061632, repeatEverySeconds: null }]
  expect(describeAlertRules('speed', rules, 'mi')).toContain('22 mph')
  expect(describeAlertRules('speed', rules, 'mi')).toContain('28 mph')
  expect(formatAlertPresetSummary('speed', rules, 'mi')).toBe('22–28 mph')
  expect(formatAlertPresetSummary('speed', rules, 'km')).toBe('35.4–45.1 km/h')
  const tempRules = [
    { threshold: 80, thresholdMax: null, repeatEverySeconds: null },
    { threshold: 90, thresholdMax: null, repeatEverySeconds: 10 },
  ]
  expect(formatAlertPresetSummary('motor-temp', tempRules, 'km', 'fahrenheit')).toBe('176°, 194°↻')
  expect(describeAlertRules('motor-temp', tempRules, 'km', 'fahrenheit')).toContain('176° and 194°')
  const tempConfig = getAlertDialConfig('motor-temp', null)
  expect(
    renderPreviewTemplate(
      'Motor {value} {unit}',
      80,
      '°C',
      tempConfig,
      'motor-temp',
      null,
      'km',
      'fahrenheit',
    ),
  ).toBe('Motor 176 °F')
})

const REAL_THRESHOLDS = [0, 2.5, 18.5, 22.5, 35, 36.21024, 40.2336, 62.5, 77.77777777777777, 98.6]
const snapped = REAL_THRESHOLDS.map((threshold) => ({
  threshold,
  thresholdMax: null,
  repeatEverySeconds: null,
}))

test('alert thresholds keep their exact display rounding per quantity and unit', () => {
  expect(formatAlertPresetSummary('speed', snapped, 'km')).toMatchInlineSnapshot(
    `"0 km/h, 2.5 km/h, 18.5 km/h, 22.5 km/h, 35 km/h, 36.2 km/h, 40.2 km/h, 62.5 km/h, 77.8 km/h, 98.6 km/h"`,
  )
  expect(formatAlertPresetSummary('speed', snapped, 'mi')).toMatchInlineSnapshot(
    `"0 mph, 1.6 mph, 11.5 mph, 14 mph, 21.7 mph, 22.5 mph, 25 mph, 38.8 mph, 48.3 mph, 61.3 mph"`,
  )
  expect(formatAlertPresetSummary('motor-temp', snapped, 'km', 'celsius')).toMatchInlineSnapshot(
    `"0°, 3°, 19°, 23°, 35°, 36°, 40°, 63°, 78°, 99°"`,
  )
  expect(
    formatAlertPresetSummary('controller-temp', snapped, 'mi', 'fahrenheit'),
  ).toMatchInlineSnapshot(`"32°, 37°, 65°, 73°, 95°, 97°, 104°, 145°, 172°, 209°"`)
  expect(formatAlertPresetSummary('battery', snapped, 'mi', 'fahrenheit')).toMatchInlineSnapshot(
    `"0%, 3%, 19%, 23%, 35%, 36%, 40%, 63%, 78%, 99%"`,
  )
})

test('spoken previews keep whole numbers for every unit', () => {
  const spoken = (
    controlId: string,
    distanceUnit: DistanceUnit,
    temperatureUnit: TemperatureUnit,
  ) =>
    REAL_THRESHOLDS.map((threshold) => {
      const dial = getAlertDialConfig(controlId, null)
      return renderPreviewTemplate(
        '{value} {unit}',
        threshold,
        dial.unit,
        dial,
        controlId,
        null,
        distanceUnit,
        temperatureUnit,
      )
    }).join(', ')
  expect(spoken('speed', 'mi', 'celsius')).toMatchInlineSnapshot(
    `"0 mph, 2 mph, 11 mph, 14 mph, 22 mph, 22 mph, 25 mph, 39 mph, 48 mph, 61 mph"`,
  )
  expect(spoken('motor-temp', 'km', 'celsius')).toMatchInlineSnapshot(
    `"0 °C, 3 °C, 19 °C, 23 °C, 35 °C, 36 °C, 40 °C, 63 °C, 78 °C, 99 °C"`,
  )
  expect(spoken('motor-temp', 'km', 'fahrenheit')).toMatchInlineSnapshot(
    `"32 °F, 37 °F, 65 °F, 73 °F, 95 °F, 97 °F, 104 °F, 145 °F, 172 °F, 209 °F"`,
  )
  expect(spoken('battery', 'mi', 'fahrenheit')).toMatchInlineSnapshot(
    `"0.0 V, 2.5 V, 18.5 V, 22.5 V, 35.0 V, 36.2 V, 40.2 V, 62.5 V, 77.8 V, 98.6 V"`,
  )
  expect(spoken('motor-current', 'mi', 'fahrenheit')).toMatchInlineSnapshot(
    `"0 A, 3 A, 19 A, 23 A, 35 A, 36 A, 40 A, 63 A, 78 A, 99 A"`,
  )
})

test('new alerts store the same canonical thresholds for every unit', () => {
  const stored = (
    controlId: string,
    distanceUnit: DistanceUnit,
    temperatureUnit: TemperatureUnit,
  ) => {
    const { threshold, thresholdMax } = getNewFormDefaults(
      getAlertDialConfig(controlId, null),
      'preset:beep',
      'preset:beep',
      controlId,
      null,
      distanceUnit,
      temperatureUnit,
    )
    return [threshold, thresholdMax]
  }
  expect(stored('speed', 'mi', 'celsius')).toMatchInlineSnapshot(`
    [
      35.405568,
      45.061631999999996,
    ]
  `)
  expect(stored('motor-temp', 'km', 'celsius')).toMatchInlineSnapshot(`
    [
      70,
      75,
    ]
  `)
  expect(stored('motor-temp', 'km', 'fahrenheit')).toMatchInlineSnapshot(`
    [
      70,
      75,
    ]
  `)
  expect(stored('controller-temp', 'km', 'fahrenheit')).toMatchInlineSnapshot(`
    [
      50,
      75,
    ]
  `)
  expect(stored('battery', 'mi', 'fahrenheit')).toMatchInlineSnapshot(`
    [
      30,
      75,
    ]
  `)
  expect(stored('motor-current', 'mi', 'fahrenheit')).toMatchInlineSnapshot(`
    [
      0,
      150,
    ]
  `)
})
