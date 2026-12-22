import { useState } from 'react'
import { View } from 'react-native'

import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow, ToggleRow } from '@/components/dev/ShowcaseControls'
import { BoardWarningRow } from '@/modules/board/components/BoardWarningRow'
import { VescFaultCaptureSection } from '@/modules/board/components/VescFaultCaptureSection'
import { VescFaultRow } from '@/modules/board/components/VescFaultRow'

export function BoardWarningRowShowcase() {
  const [now] = useState(() => Date.now())
  const [dismissedKinds, setDismissedKinds] = useState<string[]>([])
  const warnings = [
    {
      boardId: 'demo',
      kind: 'cell-spread',
      severity: 'critical' as const,
      firstDetectedAtMs: now - 3 * 60 * 60 * 1000,
      lastDetectedAtMs: now - 90 * 1000,
      payloadJson: '{"peakSpread":0.27,"worstGroup":4,"balancing":true}',
    },
    {
      boardId: 'demo',
      kind: 'duty-pushback-high',
      severity: 'warn' as const,
      firstDetectedAtMs: now - 20 * 1000,
      lastDetectedAtMs: now - 20 * 1000,
      payloadJson: '{"param":"tiltback_duty","value":0.9,"bound":0.85}',
    },
  ]
  return (
    <ShowcaseCard
      name="BoardWarningRow"
      controls={
        <ToggleRow
          label="dismissed"
          value={dismissedKinds.length > 0}
          onToggle={(next) => setDismissedKinds(next ? ['cell-spread', 'duty-pushback-high'] : [])}
        />
      }
    >
      <View style={{ gap: 10 }}>
        {warnings.map((warning) => (
          <BoardWarningRow
            key={warning.kind}
            warning={warning}
            dismissed={dismissedKinds.includes(warning.kind)}
            onSetDismissed={(kind, value) =>
              setDismissedKinds((prev) =>
                value ? [...prev, kind] : prev.filter((k) => k !== kind),
              )
            }
          />
        ))}
      </View>
    </ShowcaseCard>
  )
}

export function VescFaultRowShowcase() {
  const [now] = useState(() => Date.now())
  const [dismissedIds, setDismissedIds] = useState<string[]>([])
  const faults = [
    {
      id: 'active',
      boardId: 'demo',
      code: 2,
      occurredAtMs: now - 45 * 1000,
      lastObservedAtMs: now - 1000,
      clearedAtMs: null,
    },
    {
      id: 'cleared',
      boardId: 'demo',
      code: 4,
      occurredAtMs: now - 26 * 60 * 60 * 1000,
      lastObservedAtMs: now - 26 * 60 * 60 * 1000 + 2000,
      clearedAtMs: now - 26 * 60 * 60 * 1000 + 2000,
    },
    {
      id: 'unknown',
      boardId: 'demo',
      code: 247,
      occurredAtMs: now - 3 * 60 * 60 * 1000,
      lastObservedAtMs: now - 3 * 60 * 60 * 1000 + 4000,
      clearedAtMs: now - 3 * 60 * 60 * 1000 + 4000,
    },
  ]
  return (
    <ShowcaseCard
      name="VescFaultRow"
      controls={
        <ToggleRow
          label="dismissed"
          value={dismissedIds.length > 0}
          onToggle={(next) => setDismissedIds(next ? faults.map((f) => f.id) : [])}
        />
      }
    >
      <View style={{ gap: 10 }}>
        {faults.map((fault) => (
          <VescFaultRow
            key={fault.id}
            fault={{ ...fault, dismissed: dismissedIds.includes(fault.id) }}
            onSetDismissed={(id, value) =>
              setDismissedIds((prev) => (value ? [...prev, id] : prev.filter((k) => k !== id)))
            }
          />
        ))}
      </View>
    </ShowcaseCard>
  )
}

function buildCaptureSamples(openedAtMs: number) {
  let t = openedAtMs - 5_000
  const samples = []
  while (t <= openedAtMs) {
    const offset = (t - openedAtMs) / 1000
    samples.push({
      capturedAtMs: Math.round(t),
      speed: Math.max(0, 24 - Math.abs(offset) * 2),
      dutyCycle: Math.min(0.98, 0.42 + Math.max(0, -offset) * 0.09),
      erpm: 4200,
      batteryVoltage: 58.4 - Math.max(0, -offset) * 0.7,
      batteryCurrent: 18 + Math.max(0, -offset) * 6,
      motorCurrent: 41 + Math.max(0, -offset) * 9,
      tempMosfet: 48.2,
      tempMotor: 61.5,
      pitch: -3.4 - offset,
      roll: 1.2,
      balancePitch: -2.9,
      adc1: 3.1,
      adc2: 0.1,
      state: 4,
    })
    t += 33
  }
  return samples
}

export function VescFaultCaptureSectionShowcase() {
  const [now] = useState(() => Date.now())
  const [state, setState] = useState('captured')
  const samples = buildCaptureSamples(now - 60_000)
  const capture = {
    occurrenceId: 'occ',
    boardId: 'demo',
    startedAtMs: now - 65_000,
    openedAtMs: now - 60_000,
    sampleCount: samples.length,
    samples: state === 'empty' ? [] : samples,
  }

  return (
    <ShowcaseCard
      name="VescFaultCaptureSection"
      controls={
        <ChipRow
          label="state"
          options={['captured', 'empty', 'loading']}
          selected={state}
          onSelect={setState}
        />
      }
    >
      <VescFaultCaptureSection
        capture={state === 'loading' ? null : capture}
        loading={state === 'loading'}
      />
    </ShowcaseCard>
  )
}
