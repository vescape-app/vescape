import { useEffect, useState } from 'react'
import { useSharedValue } from 'react-native-reanimated'

import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow } from '@/components/dev/ShowcaseControls'
import { LiveMetricCard } from '@/modules/board/components/LiveMetricCard'
import { presentTelemetryMetric, telemetry } from '@/modules/board/constants/telemetry'

const ROW_WINDOW_MS = 5 * 60_000

function demoSeries(spanMs: number, base: number, swing: number, phase = 0) {
  const now = Date.now()
  return Array.from({ length: Math.floor(spanMs / 5000) }, (_, i) => ({
    ts: now - spanMs + i * 5000,
    value: base + swing * Math.sin(i / 4 + phase),
  }))
}

export function LiveMetricCardShowcase() {
  const [kind, setKind] = useState('single')
  const [history, setHistory] = useState('full')
  const spanMs = history === 'full' ? ROW_WINDOW_MS : history === 'short' ? 40_000 : 0
  const first = useSharedValue<number | null>(null)
  const second = useSharedValue<number | null>(null)

  const split = kind === 'split'
  const series =
    kind === 'single'
      ? [
          {
            title: 'Motor current',
            metric: telemetry.motorCurrent,
            value: first,
            points: demoSeries(spanMs, 20, 15),
          },
        ]
      : split
        ? [
            {
              title: 'Motor temp',
              metric: telemetry.motorTemp,
              value: first,
              points: demoSeries(spanMs, 62, 6),
            },
            {
              title: 'Ctrl temp',
              metric: telemetry.controllerTemp,
              value: second,
              points: demoSeries(spanMs, 38, 3, 1.5),
            },
          ]
        : [
            {
              title: 'Pitch',
              metric: telemetry.pitch,
              value: first,
              points: demoSeries(spanMs, 1, 4),
            },
            {
              title: 'Roll',
              metric: telemetry.roll,
              value: second,
              points: demoSeries(spanMs, -1, 3, 1.5),
            },
          ]
  const lines = series.map((line) => ({
    ...line,
    metric: presentTelemetryMetric(line.metric, 'km'),
    onPress: split ? () => {} : undefined,
  }))

  useEffect(() => {
    first.value = series[0].points.at(-1)?.value ?? null
    second.value = series[1]?.points.at(-1)?.value ?? null
  })

  return (
    <ShowcaseCard
      name="LiveMetricCard"
      controls={
        <>
          <ChipRow
            label="lines"
            options={['single', 'pair', 'split']}
            selected={kind}
            onSelect={setKind}
          />
          <ChipRow
            label="history"
            options={['full', 'short', 'none']}
            selected={history}
            onSelect={setHistory}
          />
        </>
      }
    >
      <LiveMetricCard
        lines={lines}
        peaks={kind === 'single' ? 'range' : split ? 'max' : undefined}
        windowMs={ROW_WINDOW_MS}
        onPress={() => {}}
      />
    </ShowcaseCard>
  )
}
