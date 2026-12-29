import { View } from 'react-native'
import { useCallback, useState } from 'react'

import { RulerDial } from '@/components/controls/dial/RulerDial'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow, ValueRow } from '@/components/dev/ShowcaseControls'

const RANGE_CONFIGS = {
  atrThreshold: { min: 0, max: 5, step: 0.5 },
  angleI: { min: 0, max: 0.5, step: 0.001 },
  atrBoost: { min: -100, max: 100, step: 1 },
  turnBoost: { min: 0, max: 10000, step: 5 },
  tune: { min: -5, max: 5, step: 1 },
  small: { min: 0, max: 10, step: 0.5 },
  medium: { min: 0, max: 100, step: 1 },
  large: { min: -50, max: 50, step: 5 },
  mph: { min: 0, max: 50 / 1.609344, step: 1 },
  signedMph: { min: -50 / 1.609344, max: 50 / 1.609344, step: 1 },
} as const

type RangeKey = keyof typeof RANGE_CONFIGS

export function RulerDialShowcase() {
  const [value, setValue] = useState(5.0)
  const [range, setRange] = useState<RangeKey>('small')
  const config = RANGE_CONFIGS[range]

  const handleRangeChange = useCallback((r: string) => {
    const key = r as RangeKey
    const c = RANGE_CONFIGS[key]
    setRange(key)
    if (key === 'angleI' || key === 'atrBoost' || key === 'turnBoost') {
      setValue({ angleI: 0.026, atrBoost: 40, turnBoost: 200 }[key])
      return
    }
    setValue((prev) =>
      key === 'mph' || key === 'signedMph'
        ? 24.854847689493358
        : Math.max(c.min, Math.min(c.max, prev)),
    )
  }, [])

  return (
    <ShowcaseCard
      name="RulerDial"
      controls={
        <>
          <ValueRow label="value" value={value} />
          <ChipRow
            label="range"
            options={Object.keys(RANGE_CONFIGS)}
            selected={range}
            onSelect={handleRangeChange}
          />
        </>
      }
    >
      <RulerDial
        value={value}
        previousValue={
          range === 'mph' || range === 'signedMph'
            ? 36 / 1.609344
            : config.min + (config.max - config.min) * 0.3
        }
        min={config.min}
        max={config.max}
        step={config.step}
        displayDecimals={range === 'mph' || range === 'signedMph' ? 1 : undefined}
        unit={range === 'mph' || range === 'signedMph' ? 'mph' : undefined}
        onValueChange={setValue}
      />
    </ShowcaseCard>
  )
}

export function CompactRulerDialShowcase() {
  const [value, setValue] = useState(0.5)

  return (
    <ShowcaseCard name="RulerDial Compact" controls={<ValueRow label="value" value={value} />}>
      <View style={{ width: 180 }}>
        <RulerDial
          value={value}
          previousValue={0.3}
          min={0}
          max={1}
          step={0.01}
          onValueChange={setValue}
        />
      </View>
    </ShowcaseCard>
  )
}

export function AlertPercentageRulerDialShowcase() {
  const [threshold, setThreshold] = useState(80)

  return (
    <ShowcaseCard
      name="RulerDial Alert Percentage"
      controls={<ValueRow label="threshold" value={`${threshold}%`} />}
    >
      <RulerDial
        value={threshold}
        previousValue={65}
        min={0}
        max={100}
        step={1}
        unit="%"
        onValueChange={setThreshold}
      />
    </ShowcaseCard>
  )
}

export function GeigerAlertRulerDialShowcase() {
  const [threshold, setThreshold] = useState(35)
  const [thresholdMax, setThresholdMax] = useState(75)

  return (
    <ShowcaseCard
      name="RulerDial Geiger Alert"
      controls={
        <>
          <ValueRow label="threshold" value={`${threshold}%`} />
          <ValueRow label="max" value={`${thresholdMax}%`} />
        </>
      }
    >
      <RulerDial
        value={threshold}
        previousValue={25}
        min={0}
        max={100}
        step={1}
        unit="%"
        indicatorGlow="right"
        valueChangeMode="commit"
        onValueChange={setThreshold}
      />
      <RulerDial
        value={thresholdMax}
        previousValue={85}
        min={0}
        max={100}
        step={1}
        unit="%"
        indicatorGlow="left"
        valueChangeMode="commit"
        onValueChange={setThresholdMax}
      />
    </ShowcaseCard>
  )
}
