import { useState } from 'react'
import type { ExternalBattery } from 'vescape-core'

import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow, ToggleRow } from '@/components/dev/ShowcaseControls'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { ExternalBatteryLinkPrompt } from '@/modules/battery/components/ExternalBatteryLinkPrompt'
import { ExternalBatteryReadings } from '@/modules/battery/components/ExternalBatteryReadings'
import { ExternalBatteryRow } from '@/modules/battery/components/ExternalBatteryRow'
import { externalBatteryStatus } from '@/modules/battery/lib/externalBattery'

const SAVED: ExternalBattery = {
  id: 'pack',
  name: 'Stoked pack',
  type: 'ssbms',
  typeLabel: 'SSBMS',
  boardId: null,
  linked: true,
  phase: 'idle',
  error: null,
  reading: null,
  rssi: null,
}

const reading = (ageMs: number) => ({
  capturedAtMs: Date.now() - ageMs,
  cellVoltages: Array.from({ length: 20 }, (_, index) =>
    index === 6 ? 3.846 : 4.05 + (index % 5) / 150,
  ),
})

const STATES: Record<string, () => Partial<ExternalBattery>> = {
  live: () => ({ phase: 'live', reading: reading(0), rssi: -55 }),
  'weak signal': () => ({ phase: 'live', reading: reading(0), rssi: -79 }),
  stale: () => ({ phase: 'connecting', error: 'disconnected', reading: reading(4 * 60_000) }),
  connecting: () => ({ phase: 'connecting' }),
  failed: () => ({ phase: 'connecting', error: 'connect-failed' }),
  'other phone': () => ({ linked: false }),
  unsupported: () => ({ type: 'future-bms', typeLabel: null }),
}

export function ExternalBatteryShowcase() {
  const [state, setState] = useState('live')
  const battery = { ...SAVED, ...STATES[state]!() }

  return (
    <ShowcaseCard
      name="ExternalBattery row and readings"
      controls={
        <ChipRow label="state" options={Object.keys(STATES)} selected={state} onSelect={setState} />
      }
    >
      <SettingsCard>
        <ExternalBatteryRow battery={battery} owner="Standalone" onPress={() => {}} />
      </SettingsCard>
      <ExternalBatteryReadings
        connection={battery}
        empty={externalBatteryStatus(battery).detail ?? 'Waiting for the first cell reading.'}
      />
    </ShowcaseCard>
  )
}

export function ExternalBatteryLinkPromptShowcase() {
  const [busy, setBusy] = useState(false)
  return (
    <ShowcaseCard
      name="ExternalBatteryLinkPrompt"
      controls={<ToggleRow label="busy" value={busy} onToggle={setBusy} />}
    >
      <ExternalBatteryLinkPrompt
        batteries={[SAVED, { id: 'spare', name: 'Spare pack' }]}
        busy={busy}
        onLink={() => {}}
        onNew={() => {}}
      />
    </ShowcaseCard>
  )
}
